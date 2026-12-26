import { diagnosticSession, type Trace } from "./diagnostics.ts";
import {
  LastTrace,
  Tuning,
  useVoiceDevices,
  SaveCalls,
  KeyReady,
  Preferences,
  openVoiceSettings,
  VoiceIcon,
  VoiceSettings,
  messages,
} from "./settings.tsx";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import {
  defineFacet,
  withAbortSignal,
  Translations,
  PI_WORKSPACE,
  type SessionId,
  type WorkspaceId,
  type Context,
} from "@earendil-works/pi-roam/v1";
import {
  AgentConversation,
  ROOT_MAIN,
} from "@earendil-works/pi-roam/v1/sessions";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
  pageHold,
  usePageSlot,
  useMe,
  useSelection,
  useRegistry,
  useHeld,
  useAction,
  useLinks,
  createPortal,
} from "@earendil-works/pi-roam/v1/web";

import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import {
  composerPart,
  type ComposerButtonProps,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { VoiceButton, bind, unbind, useHasComposer } from "./composer.tsx";
import {
  useSyncExternalStore,
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { capture } from "./history.ts";
import { Broker, Recent, History } from "./contract.ts";
import { GroupReaders } from "./group-reader.ts";
import type { ReadGroup } from "./groups.ts";
import { voice } from "./plugin.ts";
import { roamFeed } from "./roam.ts";
import { Control, type Channel } from "./control.ts";
import { startCall } from "./call.ts";

import { getActivity, subscribeActivity } from "./conversation.ts";
import { notifications } from "./announcements.ts";
import { onEntry } from "./subscriptions.ts";
import styles from "./voice.module.css";
const screen = { workspace: PI_WORKSPACE, screen: voice.id("threads") };
function FeedLink({
  trace,
  session,
  conversation,
  feeds,
  watch,
}: {
  watch?: () => void;
  trace?: Trace;
  session: SessionId;
  conversation: ConversationKey;
  feeds: Map<string, Channel>;
}) {
  const hold = useHeld(
    AgentConversation,
    { session, conversation },
    [] as const,
  );
  const held = hold.kind === "ready" ? hold.held : undefined;
  const { overlap } = useAction(held);
  useEffect(() => {
    const reader = held?.can.read;
    if (!reader || !watch) return;
    const controller = new AbortController();
    const changed = onEntry(watch);
    let release: (() => void) | undefined;
    void overlap((ctx) =>
      reader.view.watch(withAbortSignal(controller.signal, ctx)),
    ).then((result) => {
      if (result.kind !== "done") return;
      const handle = result.value;
      if (controller.signal.aborted) {
        void handle.stop();
        return;
      }
      release = () => void handle.stop();
      changed(handle.value);
      handle.start(async (event) => {
        if (!controller.signal.aborted && event.kind === "value")
          changed(event.value);
      });
    });
    return () => {
      controller.abort();
      release?.();
    };
  }, [held, watch, overlap]);
  useLayoutEffect(() => {
    if (!held) {
      if (hold.kind === "failed" || hold.kind === "unavailable")
        trace?.("feed.failed", { reason: hold.kind });
      return;
    }
    trace?.("feed.ready", {
      canRead: Number(!!held.can.read),
      canSend: Number(!!held.can.send),
      canStop: Number(!!held.can.stop),
    });
    async function run<T>(fn: (ctx: Context) => Promise<T>) {
      const result = await overlap(fn);
      if (result.kind !== "done") {
        trace?.("feed.failed", { reason: "rejected" });
        throw Error("Thread unavailable");
      }
      return result.value;
    }
    feeds.set(session, {
      history: (options) =>
        run((ctx) => roamFeed(held, ctx, trace).history(options)),
      submit: (...a) => run((ctx) => roamFeed(held, ctx).submit(...a)),
      stop: () =>
        run(async (ctx) => {
          if (!held.can.stop) throw Error("No stop access");
          await held.can.stop.abort(ctx);
        }),
    });
    return () => {
      feeds.delete(session);
    };
  }, [session, held, feeds, overlap, trace, hold.kind]);
  return null;
}
function Voice() {
  const me = useMe();
  return me?.kind === "person" && me.owner ? <Panel key={me.person} /> : null;
}
function Panel() {
  useVoiceDevices();
  const [tuning] = usePageSlot(Tuning);
  const activity = useSyncExternalStore(subscribeActivity, getActivity);
  const [watched, watch] = useState<string[]>([]);
  const scheduler = useRef<ReturnType<typeof notifications> | undefined>(
    undefined,
  );
  const [notify] = useState(() => () => scheduler.current?.notify());
  const [shown, show] = useState(false),
    [phase, setPhase] = useState<"off" | "connecting" | "live">("off"),
    [muted, mute] = useState(false);
  const on = phase !== "off";
  const hold = useHeld(Broker, {}, [] as const),
    held = hold.kind === "ready" ? hold.held : undefined;
  const { overlap } = useAction(held);
  const api = held?.plain;
  const history = useHeld(History, {}, [] as const),
    archive = history.kind === "ready" ? history.held : undefined;
  const { overlap: saveCall } = useAction(archive);
  const [saveCalls] = usePageSlot(SaveCalls);
  const transcript = useRef<ReturnType<typeof capture> | undefined>(undefined);
  const [notSaved, setNotSaved] = useState(false);
  const [configured, configure] = usePageSlot(KeyReady);
  const [error, setError] = useState("");
  const [{ engine, model, voice: chosen, handsFree, updates }] =
    usePageSlot(Preferences);
  const options = {
    engine,
    voice: chosen,
    model: model.trim() || "gpt-6-luna",
  };
  const list = useSelection(Recent, screen);
  const GroupReader = useRegistry(GroupReaders);
  const readGroup = useRef<ReadGroup | undefined>(undefined);
  const route = useRoute(),
    links = useLinks();
  const current =
    route.kind === "target" && route.target.kind === "workspace"
      ? route.target.workspace
      : undefined;
  const rows = list.kind === "ready" ? list.rows : [];
  const retryOrigin = useRef<ComposerButtonProps["where"] | undefined>(
    undefined,
  );
  const [origin, setOrigin] = useState<ComposerButtonProps["where"]>();
  const { run: loadMore, pending: loading, error: pageError } = useAction();
  const more = list.kind === "ready" && list.moreAfter ? list.more : undefined;
  useEffect(() => {
    if (on && more && !loading && !pageError) void loadMore(more);
  }, [on, more, loading, loadMore, pageError]);
  const [requested, request] = useState<string[]>([]);
  const [feeds] = useState(() => new Map<string, Channel>());
  const available = rows.map((r): Pick<typeof r, "row" | "name" | "summary"> & { facts?: typeof r } => ({
    row: r.row,
    name: r.name,
    summary: r.summary,
    facts: r,
  }));
  const pinned = origin?.session;
  if (pinned && !available.some((r) => r.row === pinned))
    available.unshift({ row: pinned, name: "Starting session", summary: null });
  // Evaluate snooze expiry at tool time, not at the last React render.
  const threads = () => {
    const now = Date.now();
    return available.map((r) => ({
      id: r.row,
      title: r.name,
      status: typeof r.summary?.run === "string" ? r.summary.run : "unknown",
      group: r.facts ? readGroup.current?.(r.facts, now) : undefined,
    }));
  };
  const groupsReady = () => !!readGroup.current && list.kind === "ready" && !list.moreAfter;
  const [lines, setLines] = useState<{ role: string; text: string }[]>([]);
  const captions = useRef<HTMLDivElement>(null);
  const [question, ask] = useState("");
  const decision = useRef<((answer: boolean) => void) | undefined>(undefined);
  const latest = useRef({ threads, groupsReady, current, links, updates });
  useLayoutEffect(() => {
    latest.current = { threads, groupsReady, current, links, updates };
  });
  const diagnostics = useRef<ReturnType<typeof diagnosticSession> | undefined>(
    undefined,
  );
  const hasComposer = useHasComposer();
  const [callId, setCallId] = usePageSlot(LastTrace),
    [loggingFailed, setLoggingFailed] = useState(false);
  const call = useRef<ReturnType<typeof startCall> | undefined>(undefined),
    control = useRef<Control | undefined>(undefined);
  function answer(yes: boolean) {
    if (decision.current)
      diagnostics.current?.trace("confirmation.answer", {
        reason: yes ? "approved" : "declined",
      });
    decision.current?.(yes);
    decision.current = undefined;
    ask("");
  }
  function end(reason = "") {
    if (reason)
      diagnostics.current?.trace("call.failure", {
        reason: reason.includes("timed out")
          ? "timeout"
          : reason.includes("disconnected")
            ? "network"
            : "error",
      });
    void transcript.current?.end(!!reason);
    transcript.current = undefined;
    diagnostics.current?.end(reason ? "error" : "hangup");
    answer(false);
    control.current?.close();
    control.current = undefined;
    call.current?.close();
    call.current = undefined;
    setPhase("off");
    mute(false);
    request([]);
    watch([]);
    setOrigin(undefined);
    setError(reason);
    if (reason) show(true);
  }
  useEffect(() => {
    if (!api) {
      configure(false);
      if (call.current) end("Connection to Pi lost.");
      return;
    }
    let live = true;
    void overlap((ctx) => api.configured({}, ctx)).then((r) => {
      if (live && r.kind === "done") configure(r.value);
    });
    return () => {
      live = false;
    };
  }, [api, overlap]);
  useEffect(
    () => () => {
      control.current?.close();
      call.current?.close();
      void transcript.current?.end(true);
      diagnostics.current?.end("shutdown");
      decision.current?.(false);
    },
    [],
  );
  useEffect(() => {
    const el = captions.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines, shown]);
  useEffect(() => {
    if (phase !== "live" || !updates) return;
    const c = control.current;
    if (!c) return;
    const queue = notifications(() =>
      c.check(
        (title, text) =>
          control.current === c &&
          latest.current.updates &&
          !decision.current &&
          !!call.current?.announce(title, text),
      ),
    );
    scheduler.current = queue;
    return () => {
      queue.close();
      scheduler.current = undefined;
    };
  }, [phase, updates]);
  function append(role: string, text: string) {
    setLines((prev) => {
      const last = prev.at(-1);
      if (role !== "Thread" && last?.role === role)
        return [
          ...prev.slice(0, -1),
          { role, text: (last.text + text).slice(-2500) },
        ];
      return [...prev.slice(-79), { role, text }];
    });
  }
  useLayoutEffect(() => () => unbind(), []);
  useLayoutEffect(() => {
    bind(
      {
        press(where) {
          if (call.current) {
            end();
            return;
          }
          if (!configured || !api) {
            openVoiceSettings();
            return;
          }
          begin(where);
        },
        settings: openVoiceSettings,
        details: () => show(true),
      },
      muted ? "muted" : phase,
    );
  });
  function begin(where?: ComposerButtonProps["where"]) {
    if (!api || call.current) return;
    setError("");
    setLines([]);
    setLoggingFailed(false);
    const log = diagnosticSession(
      async (id, rows) => {
        const saved = await overlap((ctx) =>
          api.record({ call: id, batch: JSON.stringify(rows) }, ctx),
        );
        return saved.kind === "done" && saved.value;
      },
      () => {
        if (diagnostics.current === log) setLoggingFailed(true);
      },
    );
    diagnostics.current = log;
    setNotSaved(saveCalls && !archive);
    const record =
      saveCalls && archive
        ? capture(
            log.id,
            where?.session ?? "",
            async (snapshot) => {
              const answer = await saveCall((ctx) =>
                archive.plain.save({ snapshot }, ctx),
              );
              return answer.kind === "done" && answer.value;
            },
            () => {
              if (diagnostics.current === log) {
                setNotSaved(true);
                show(true);
              }
            },
          )
        : undefined;
    transcript.current = record;
    setCallId(log.id.slice(0, 8));
    log.trace("call.start", {
      reason: options.engine,
      pinned: Number(!!where?.session),
      threads: available.length,
      autoSend: Number(handsFree),
      announcements: Number(updates),
    });
    setPhase("connecting");
    show(saveCalls && !archive);
    retryOrigin.current = where;
    setOrigin(where);
    if (where?.session) request([where.session]);
    const c: Control = new Control(
      {
        trace: log.trace,
        task: (session, request) => {
          if (control.current !== c) return;
          record?.task(session, request);
          watch((old) => (old.includes(session) ? old : [...old, session]));
        },
        threads: () => latest.current.threads(),
        groupsReady: () => latest.current.groupsReady(),
        current: () => latest.current.current,
        async channel(id) {
          if (!feeds.has(id))
            log.trace("feed.open", { pinned: Number(where?.session === id) });
          request((old) => (old.includes(id) ? old : [...old, id]));
          for (let i = 0; i < 100 && control.current === c; i++) {
            const f = feeds.get(id);
            if (f) return f;
            await new Promise((r) => setTimeout(r, 80));
          }
          log.trace("feed.timeout");
          throw Error("Feed unavailable");
        },
        open(id) {
          latest.current.links.open({
            kind: "workspace",
            workspace: id as WorkspaceId,
          });
        },
        async create(name) {
          const r = await overlap((ctx) => api.create({ name }, ctx));
          if (r.kind !== "done") throw Error("Create failed");

          return r.value;
        },
        confirm(prompt) {
          if (handsFree && /^(Send to |Queue for )/.test(prompt)) {
            log.trace("confirmation.answer", { reason: "automatic" });
            return Promise.resolve(true);
          }
          log.trace("confirmation.request");
          show(true);
          ask(prompt);
          return new Promise((resolve) => {
            decision.current = resolve;
          });
        },
        log(text) {
          if (control.current === c) append("Thread", text);
        },
      },
      where?.session,
    );
    control.current = c;
    try {
      call.current = startCall(
        options,
        async (input) => {
          const r = await overlap((ctx) => api.connect(input, ctx));
          if (r.kind !== "done") throw Error("Connection failed");
          return r.value;
        },
        {
          trace: log.trace,
          origin: where?.session,
          tuning,
          interrupted: () => {
            if (control.current === c && decision.current) answer(false);
          },
          execute: async (tool) => {
            try {
              const result = await c.execute(tool);
              if (tool.name === "send_request" || tool.name === "send_message")
                notify();
              return result;
            } catch (e) {
              if (control.current === c)
                append(
                  "Thread",
                  `${tool.name} failed · check thread and access`,
                );
              throw e;
            }
          },
          caption: (role, text) => {
            if (control.current === c) {
              record?.caption(role, text);
              append(role, text);
            }
          },
          replacing: () => {
            answer(false);
            append(
              "Thread",
              "Reconnecting · starting a fresh voice session. Earlier work is still tracked.",
            );
          },
          ended: () => {
            if (control.current === c) end();
          },
          error: (reason) => {
            if (control.current === c) end(reason);
          },
          ready: () => {
            log.trace("call.ready");
            setPhase("live");
          },
        },
      );
    } catch {
      end("WebRTC is not available in this browser.");
    }
  }
  return (
    <>
      {on && GroupReader && <GroupReader sink={readGroup} />}
      {available
        .filter((r) => requested.includes(r.row))
        .map((r) => (
          <FeedLink
            key={r.row}
            trace={diagnostics.current?.trace}
            session={r.row as SessionId}
            conversation={
              (pinned === r.row ? origin?.conversation : undefined) ??
              (r.summary?.main as ConversationKey | undefined) ??
              ROOT_MAIN
            }
            feeds={feeds}
            watch={updates && watched.includes(r.row) ? notify : undefined}
          />
        ))}
      {on &&
        !shown &&
        !hasComposer &&
        createPortal(
          <button
            type="button"
            className={styles.returnCall}
            onClick={() => show(true)}
          >
            {muted ? "Muted" : "Voice active"} · Controls
          </button>,
          document.body,
        )}
      {shown &&
        createPortal(
          <aside className={styles.panel} aria-label="Pi Voice">
            <header>
              <strong>Pi Voice</strong>
              <small>
                {on
                  ? activity === "reconnecting"
                    ? "Reconnecting…"
                    : phase === "connecting"
                      ? "Connecting…"
                      : muted
                        ? "Muted"
                        : activity === "user"
                          ? "Listening"
                          : activity.charAt(0).toUpperCase() + activity.slice(1)
                  : "OpenAI · WebRTC"}
              </small>
              <button
                type="button"
                aria-label="Minimize"
                onClick={() => show(false)}
              >
                −
              </button>
            </header>
            {on && pinned && (
              <small>
                Started in {available.find((r) => r.row === pinned)?.name}
              </small>
            )}
            {callId && (
              <small>
                Local trace · <code>{callId}</code>
                {loggingFailed ? " · Could not save all events" : ""}
              </small>
            )}
            {notSaved && (
              <small role="alert">
                Transcript may be incomplete or unavailable.
              </small>
            )}
            {on && transcript.current && !notSaved && (
              <small>Saving captions to this Pi</small>
            )}
            {lines.length > 0 && (
              <div ref={captions} className={styles.captions}>
                {lines.map((l, i) => (
                  <p key={i}>
                    <b>{l.role}</b> {l.text}
                  </p>
                ))}
              </div>
            )}
            {question && (
              <div className={styles.question}>
                {question}
                <footer>
                  <button type="button" onClick={() => answer(false)}>
                    Decline
                  </button>
                  <button type="button" onClick={() => answer(true)}>
                    Confirm
                  </button>
                </footer>
              </div>
            )}
            {error && <small role="alert">{error}</small>}
            <footer>
              {!on && error && configured && api && (
                <button
                  type="button"
                  onClick={() => begin(retryOrigin.current)}
                >
                  Start new call
                </button>
              )}
              {on ? (
                <>
                  <button
                    type="button"
                    disabled={phase !== "live"}
                    onClick={() => {
                      call.current?.mute(!muted);
                      mute(!muted);
                    }}
                  >
                    {muted ? "Unmute" : "Mute"}
                  </button>
                  <button
                    type="button"
                    className={styles.end}
                    onClick={() => end()}
                  >
                    End call
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    show(false);
                    openVoiceSettings();
                  }}
                >
                  Voice settings
                </button>
              )}
            </footer>
          </aside>,
          document.body,
        )}
    </>
  );
}
export default defineFacet((_host, self) => {
  self.contribute(Translations, messages.translations);
  preferenceSection(self, {
    name: "voice",
    title: messages.message("section"),
    icon: VoiceIcon,
    component: VoiceSettings,
  });
  pageHold(self, Voice);
  composerPart(self, {
    slot: "controls",
    part: voice.id("call"),
    component: VoiceButton,
  });
});
