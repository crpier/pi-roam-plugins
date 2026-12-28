// Generated from provider-sdk/permissions.tsx by scripts/provider-sdk.mjs. Edit the source.
import { useEffect, useState } from "react";
import { useHeld, useAction } from "@earendil-works/pi-roam/v1/web";
import { accountSetup } from "./contract.ts";
import { controls, mode, validRules } from "./policy.ts";
export function Permissions({ slot }: { slot: string }) {
  return controls.some((c) => c.slot === slot) ? <Rules slot={slot} /> : null;
}
function Rules({ slot }: { slot: string }) {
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
      {controls.some(
        (c) => c.slot === slot && !c.id.startsWith("scheduled:"),
      ) && (
        <p>
          Ask requires one approval per request. Allow needs no further
          confirmation.
        </p>
      )}
      {controls
        .filter((c) => c.slot === slot && !c.id.startsWith("scheduled:"))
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
      {controls.some(
        (c) => c.slot === slot && c.id.startsWith("scheduled:"),
      ) && (
        <details style={{ marginBlock: 12 }}>
          <summary>
            Scheduled access ·{" "}
            {policy.rules.filter((r) => r.startsWith("scheduled:")).length}{" "}
            allowed
          </summary>
          <p>
            These permissions apply to all your Scheduler runs in owner-only
            sessions, separately from direct requests. Allowed actions run
            without confirmation. Other background actions stay blocked.
          </p>
          {controls
            .filter((c) => c.slot === slot && c.id.startsWith("scheduled:"))
            .map((c) => (
              <label
                key={c.id}
                style={{ display: "flex", gap: 10, marginBlock: 12 }}
              >
                <input
                  type="checkbox"
                  disabled={!api || pending}
                  checked={policy.rules.includes(c.id)}
                  onChange={(e) =>
                    void toggle(
                      c.id,
                      e.currentTarget.checked ? "allow" : "never",
                    )
                  }
                />
                {c.label}
              </label>
            ))}
        </details>
      )}
    </div>
  );
}
