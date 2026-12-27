import { mentionType } from "@earendil-works/pi-roam/v1/web/mentions";
import { Spoken, SpokenTail, type Origin } from "./handoff.ts";
import { VoiceLook } from "./look.tsx";
import { followChat } from "./sync.ts";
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
  type SessionId,
  type Context,
} from "@earendil-works/pi-roam/v1";
import {
  AgentConversation,
  type SessionSummary,
  SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
  pageHold,
  usePageSlot,
  useMe,
  useWorkspace,
  useHeld,
  useAction,
  createPortal,
} from "@earendil-works/pi-roam/v1/web";

import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import {
  VoiceButton,
  insertDraft,
  bind,
  unbind,
  useHasComposer,
} from "./composer.tsx";
import {
  useSyncExternalStore,
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { CallReview } from "./history-view.tsx";
import { capture, type Transcript } from "./history.ts";
import { Broker, History } from "./contract.ts";
import { voice } from "./plugin.ts";
import { roamFeed } from "./roam.ts";
import { Control, type Channel } from "./control.ts";
import { startCall } from "./call.ts";

import { getActivity, subscribeActivity } from "./conversation.ts";
import { notifications } from "./announcements.ts";
import { onEntry } from "./subscriptions.ts";
import styles from "./voice.module.css";

function FeedLink({
  trace,
  session,
  conversation,
  feed,
  watch,
}: {
  watch?: () => void;
  trace?: Trace;
  session: SessionId;
  conversation: ConversationKey;
  feed: { current: Channel | undefined };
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
    feed.current = {
      history: (options) =>
        run((ctx) => roamFeed(held, ctx, trace).history(options)),
      submit: (...a) => run((ctx) => roamFeed(held, ctx).submit(...a)),
      stop: () =>
        run(async (ctx) => {
          if (!held.can.stop) throw Error("No stop access");
          await held.can.stop.abort(ctx);
        }),
    };
    return () => {
      feed.current = undefined;
    };
  }, [session, conversation, held, feed, overlap, trace, hold.kind]);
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
  const [review, setReview] = useState<Transcript>();
  const spoken = useRef(new SpokenTail());
  const lastChat = useRef("");
  const sync = useRef<ReturnType<typeof followChat> | undefined>(undefined);
  const [onChat] = useState(() => () => {
    sync.current?.notify();
    notify();
  });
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
  const route = useRoute();
  const current =
    route.kind === "target" && route.target.kind === "workspace"
      ? route.target.workspace
      : undefined;
  const workspace = useWorkspace(current, ["info", "activity"] as const);
  const data = workspace.kind === "ready" ? workspace.held.data : undefined;
  const thread =
    current && data?.info.kind === SessionWorkspace.name
      ? {
          id: current,
          title: data.info.name || "This session",
          status:
            (data.activity.summary as SessionSummary | null)?.run ?? "unknown",
        }
      : undefined;
  const [origin, setOrigin] = useState<Origin>();
  const retryOrigin = useRef<Origin | undefined>(undefined);
  const feed = useRef<Channel | undefined>(undefined);
  const [lines, setLines] = useState<{ role: string; text: string }[]>([]);
  const captions = useRef<HTMLDivElement>(null);
  const [question, ask] = useState("");
  const decision = useRef<((answer: boolean) => void) | undefined>(undefined);
  const latest = useRef({ thread, updates });
  useLayoutEffect(() => {
    latest.current = { thread, updates };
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
  function end(reason = "", offerReview = true) {
    if (reason)
      diagnostics.current?.trace("call.failure", {
        reason: reason.includes("timed out")
          ? "timeout"
          : reason.includes("disconnected")
            ? "network"
            : "error",
      });
    const record = transcript.current;
    if (record) {
      const saved = record.end(!!reason);
      if (offerReview) {
        const doc = record.snapshot();
        const log = diagnostics.current;
        if (
          doc.origin &&
          doc.lines.some((l) => l.role === "You" && l.text.trim())
        ) {
          void saved.then(() => {
            if (
              !log ||
              diagnostics.current !== log ||
              call.current ||
              retryOrigin.current?.session !== doc.origin
            )
              return;
            setReview(doc);
            show(true);
          });
        }
      }
    }
    transcript.current = undefined;
    diagnostics.current?.end(reason ? "error" : "hangup");
    answer(false);
    sync.current?.close();
    sync.current = undefined;
    lastChat.current = "";
    spoken.current = new SpokenTail();
    control.current?.close();
    control.current = undefined;
    call.current?.close();
    call.current = undefined;
    setPhase("off");
    mute(false);
    setOrigin(undefined);
    setError(reason);
    if (reason) show(true);
  }
  // Page-owned so a phone menu closing does not drop the mic. Never carry a
  // call, confirmation, retry target or caption preview into another session.
  useLayoutEffect(() => {
    if (retryOrigin.current && retryOrigin.current.session !== thread?.id) {
      if (call.current) end("", false);
      retryOrigin.current = undefined;
      diagnostics.current = undefined;
      setReview(undefined);
      setLines([]);
      setError("");
      show(false);
    }
  }, [thread?.id]);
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
        session: thread?.id,
        press(where) {
          if (
            !where.session ||
            !where.conversation ||
            where.session !== thread?.id
          )
            return;
          if (call.current) {
            end();
            return;
          }
          if (!configured || !api) {
            openVoiceSettings();
            return;
          }
          begin({ session: where.session, conversation: where.conversation });
        },
        settings: openVoiceSettings,
        details: () => show(true),
      },
      muted ? "muted" : phase,
    );
  });
  async function stillPrivate(c: Control, where: Origin) {
    if (!api || control.current !== c) return false;
    const r = await overlap((ctx) =>
      api.privateSession({ workspace: where.session }, ctx),
    );
    if (control.current !== c) return false;
    if (r.kind === "done" && r.value) return true;
    end("Voice requires an owner-only session.");
    return false;
  }
  useEffect(() => {
    const c = control.current;
    if (phase !== "live" || !c || !origin) return;
    const watcher = followChat(
      () => c.startup(),
      (value) => {
        if (control.current !== c || value === lastChat.current) return;
        if (call.current?.refresh(value)) lastChat.current = value;
      },
      () => {
        if (control.current === c) end("Could not refresh chat context.");
      },
    );
    sync.current = watcher;
    watcher.notify();
    return () => {
      watcher.close();
      if (sync.current === watcher) sync.current = undefined;
    };
  }, [phase, origin]);
  async function continueInChat() {
    const c = control.current;
    if (!c || !origin || decision.current) return;
    const excerpt = spoken.current.snapshot(origin);
    if (
      !(await stillPrivate(c, origin)) ||
      decision.current ||
      control.current !== c
    )
      return;
    if (!excerpt || !insertDraft(excerpt)) {
      setError("Open this call’s original conversation to insert the draft.");
      return;
    }
    end("", false);
    show(false);
  }
  function begin(where?: Origin) {
    if (!where || where.session !== thread?.id || !api || call.current) return;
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
            where.session,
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
      pinned: 1,
      threads: 1,
      autoSend: Number(handsFree),
      announcements: Number(updates),
    });
    setReview(undefined);
    const tail = (spoken.current = new SpokenTail());
    setPhase("connecting");
    show(saveCalls && !archive);
    retryOrigin.current = where;
    setOrigin(where);
    const c: Control = new Control({
      trace: log.trace,
      handoff: () => {
        const part = tail.take(where);
        return !handsFree && record ? part : undefined;
      },
      task: (session, request) => {
        if (control.current !== c) return;
        record?.task(session, request);
      },
      thread: () =>
        latest.current.thread?.id === where.session
          ? latest.current.thread
          : undefined,
      async channel() {
        if (!(await stillPrivate(c, where)))
          throw Error("Read access required");
        if (!feed.current) log.trace("feed.open", { pinned: 1 });
        for (let i = 0; i < 100 && control.current === c; i++) {
          if (feed.current) return feed.current;
          await new Promise((r) => setTimeout(r, 80));
        }
        log.trace("feed.timeout");
        throw Error("Feed unavailable");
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
    });
    control.current = c;
    try {
      call.current = startCall(
        options,
        async (input) => {
          let context: string;
          try {
            context = await c.startup();
          } catch {
            return {
              sdp: "",
              error:
                "Could not read this conversation. Check access and try again.",
            };
          }
          if (control.current !== c) return { sdp: "", error: "Call ended." };
          lastChat.current = context;
          const r = await overlap((ctx) =>
            api.connect({ ...input, workspace: where.session, context }, ctx),
          );
          if (r.kind !== "done") throw Error("Connection failed");
          return r.value;
        },
        {
          trace: log.trace,
          tuning,
          interrupted: () => {
            if (control.current === c && decision.current) answer(false);
          },
          execute: async (tool, current) => {
            try {
              const result = await c.execute(tool, current);
              if (tool.name === "send_request") notify();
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
          spoken: tail,
          resumed: () => sync.current?.notify(),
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
              "Reconnecting · New session. Earlier work is still tracked.",
            );
          },
          ended: () => {
            if (control.current === c) end();
          },
          error: (reason) => {
            if (control.current === c) end(reason);
          },
          ready: () => {
            sync.current?.notify();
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
      {on && origin && (
        <FeedLink
          key={callId}
          trace={diagnostics.current?.trace}
          session={origin.session}
          conversation={origin.conversation}
          feed={feed}
          watch={onChat}
        />
      )}
      {on &&
        origin?.session === thread?.id &&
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
        thread &&
        retryOrigin.current?.session === thread.id &&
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
            {on && thread && <small>{thread.title}</small>}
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
            {!on && review && (
              <>
                <details key={review.id}>
                  <summary>Review notes for the starting session</summary>
                  <CallReview doc={review} />
                </details>
                <button
                  type="button"
                  onClick={() => {
                    setReview(undefined);
                    show(false);
                  }}
                >
                  Done
                </button>
              </>
            )}
            {!review && lines.length > 0 && (
              <div ref={captions} className={styles.captions}>
                {lines.map((l, i) => (
                  <p key={i}>
                    <b>{l.role}</b> {l.text}
                  </p>
                ))}
              </div>
            )}
            {on && origin && !question && spoken.current.snapshot(origin) && (
              <>
                <button type="button" onClick={() => void continueInChat()}>
                  Continue in chat
                </button>
                <small>
                  Ends the call and adds recent captions to your draft. Nothing
                  is sent.
                </small>
              </>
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
  mentionType(self, Spoken, {
    title: messages.message("context"),
    icon: VoiceIcon,
    look: { shows: () => true, component: VoiceLook },
  });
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
