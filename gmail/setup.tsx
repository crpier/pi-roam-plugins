import { useEffect, useRef, useState } from "react";
import {
  useMe,
  useHeld,
  useAction,
  RowNote,
} from "@earendil-works/pi-roam/v1/web";
import { accountSetup } from "./contract.ts";
import { controls, mode, validRules } from "./policy.ts";
import { slots, port } from "./options.ts";
export function Setup() {
  const me = useMe();
  return me?.kind === "person" && me.owner ? (
    <div style={{ padding: 16, overflowWrap: "anywhere" }}>
      <RowNote>
        Enables owner-only sessions with this tool switched on. Results can
        reach the model and remain in history. Credentials are encrypted by Pi
        Secrets. Only connect on a trusted Pi.
      </RowNote>
      {port !== 0 && (
        <RowNote>
          Choose your Google Desktop OAuth client JSON. Google redirects to
          127.0.0.1:{port} on the Pi. For a remote Pi, first forward that
          loopback port over SSH. Use the same Google account for every grant in
          this plugin. Account identity is not checked. Finish within five
          minutes.
        </RowNote>
      )}
      <Activity key={me.person} />
      {slots.map((slot) => (
        <Connection key={me.person + slot.id} slot={slot} />
      ))}
      <RowNote>
        Disconnect removes local access, not history, cached data or the
        provider's grant. Revoke at the provider separately.
      </RowNote>
    </div>
  ) : (
    <RowNote>Owner required.</RowNote>
  );
}
function Connection({ slot }: { slot: (typeof slots)[number] }) {
  const state = useHeld(accountSetup, {}, [] as const),
    held = state.kind === "ready" ? state.held : undefined,
    api = held?.plain;
  const { run, overlap, pending } = useAction(held);
  const field = useRef<HTMLInputElement>(null);
  const [status, set] = useState("loading"),
    [message, note] = useState(""),
    [url, link] = useState("");
  useEffect(() => {
    if (!api) return;
    let live = true;
    void overlap((c) =>
      api.configure({ slot: slot.id, action: "status", value: "" }, c),
    ).then((r) => {
      if (live) set(r.kind === "done" ? r.value : "unavailable");
    });
    return () => {
      live = false;
    };
  }, [api, overlap, slot.id]);
  async function act(action: string) {
    if (!api) return;
    note("");
    try {
      let value = "";
      if (action === "begin" && field.current) {
        const file = field.current.files?.[0];
        if (!file || file.size > 16384) {
          note("Select a Desktop client JSON file.");
          return;
        }
        value = await file.text();
        field.current.value = "";
        if (!value) return;
      }
      const r = await run((c) =>
        api.configure({ action, value, slot: slot.id }, c),
      );
      if (r.kind !== "done") throw Error();
      const v = r.value;
      if (v.startsWith("https://accounts.google.com/o/oauth2/v2/auth?")) {
        link(v);
        return;
      }
      if (v === "configured" || v === "empty") {
        set(v);
        link("");
      } else {
        if (v !== "Waiting for Google consent.") link("");
        note(v);
      }
    } catch {
      note("Setup unavailable. Reopen settings.");
    }
  }
  return (
    <fieldset
      disabled={pending || !api}
      style={{
        marginBlock: 16,
        padding: 12,
        border: "1px solid currentColor",
        borderRadius: 8,
        minWidth: 0,
      }}
    >
      <legend>{slot.label}</legend>
      {status === "configured" ? (
        <>
          Configured ·{" "}
          <button onClick={() => void act("remove")}>Disconnect</button>
          <Permissions slot={slot.id} />
        </>
      ) : status !== "empty" ? (
        status
      ) : url ? (
        <>
          <a target="_blank" rel="noopener noreferrer" href={url}>
            Authorize with Google ↗
          </a>
          <p>After consenting, return here.</p>
          <button onClick={() => void act("finish")}>
            Finish connection
          </button>{" "}
          <button onClick={() => void act("cancel")}>Cancel</button>
        </>
      ) : (
        <>
          <input
            aria-label={slot.label}
            style={{ maxWidth: "100%" }}
            ref={field}
            type="file"
            autoComplete="off"
            accept=".json"
          />
          <button onClick={() => void act("begin")}>Start connection</button>
        </>
      )}
      <p role="status">{message}</p>
    </fieldset>
  );
}
function Permissions({ slot }: { slot: string }) {
  const state = useHeld(accountSetup, {}, [] as const);
  const held = state.kind === "ready" ? state.held : undefined;
  const api = held?.plain;
  const { run, overlap, pending } = useAction(held);
  const [policy, setPolicy] = useState<{
    revision: string;
    rules: string[];
  } | null>();
  function display(value: string) {
    try {
      const p = JSON.parse(value);
      if (
        typeof p.revision === "string" &&
        p.revision &&
        validRules(slot, p.rules)
      )
        return setPolicy(p);
    } catch {}
    setPolicy(null);
  }
  useEffect(() => {
    if (!api) return;
    let live = true;
    void overlap((c) =>
      api.configure({ slot, action: "permissions", value: "" }, c),
    ).then((r) => {
      if (live) display(r.kind === "done" ? r.value : "");
    });
    return () => {
      live = false;
    };
  }, [api, slot, overlap]);
  if (!policy)
    return (
      <p role="status">
        {policy === null
          ? "Permissions unavailable. Reopen settings."
          : "Loading permissions…"}
      </p>
    );
  async function toggle(id: string, choice: string) {
    if (!api || !policy) return;
    const rules = policy.rules.filter((x) => x !== id && x !== "ask:" + id);
    if (choice !== "never") rules.push(choice === "ask" ? "ask:" + id : id);
    const value = JSON.stringify({ revision: policy.revision, rules });
    try {
      const r = await run((c) =>
        api.configure({ slot, action: "permissions", value }, c),
      );
      display(r.kind === "done" ? r.value : "");
    } catch {
      setPolicy(null);
    }
  }
  return (
    <div>
      <p>
        Ask requires one approval per change. Allow needs no further
        confirmation.
      </p>
      {controls
        .filter((c) => c.slot === slot)
        .map((c) => (
          <label
            key={c.id}
            style={{
              display: "flex",
              justifyContent: "space-between",
              gap: 12,
              marginBlock: 8,
            }}
          >
            {c.label}
            <select
              value={mode(policy.rules, c.id)}
              disabled={!api || pending}
              onChange={(e) => void toggle(c.id, e.currentTarget.value)}
            >
              <option value="never">Never</option>
              <option value="ask">Ask</option>
              <option value="allow">Allow</option>
            </select>
          </label>
        ))}
    </div>
  );
}

type Entry = {
  id: string;
  at: number;
  operation: string;
  rule: string;
  outcome: string;
};
function Activity() {
  const state = useHeld(accountSetup, {}, [] as const);
  const held = state.kind === "ready" ? state.held : undefined;
  const { run, pending } = useAction(held);
  const [entries, set] = useState<Entry[] | null>();
  async function refresh() {
    if (!held) return;
    try {
      const r = await run((c) =>
        held.plain.configure({ action: "activity", slot: "", value: "" }, c),
      );
      set(r.kind === "done" ? JSON.parse(r.value) : null);
    } catch {
      set(null);
    }
  }
  return (
    <section style={{ marginBlock: 16 }}>
      <button disabled={pending || !held} onClick={() => void refresh()}>
        {entries ? "Refresh activity" : "Show recent activity"}
      </button>
      {entries === null && <p role="alert">Could not load activity.</p>}
      {entries && (
        <>
          <p>
            {entries.length
              ? "Last 50 calls. No message content."
              : "No calls yet."}
          </p>
          <div style={{ maxHeight: 280, overflow: "auto" }}>
            {entries.map((e) => (
              <p key={e.id}>
                <strong>
                  {e.operation} · {e.outcome.replaceAll("_", " ")}
                </strong>
                <br />
                {new Date(e.at).toLocaleString()} · {e.rule}
              </p>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
