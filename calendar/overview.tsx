// Generated from provider-sdk/overview.tsx by scripts/provider-sdk.mjs. Edit the source.
import { useEffect } from "react";
import { useAction, useHeld, useMe } from "@earendil-works/pi-roam/v1/web";
import { accountSetup } from "./contract.ts";
import { slots } from "./options.ts";
import type { ActivityLine } from "./review.ts";
// Optional web-only extension to our own preference panel. No setup RPC,
// credential or provider response crosses the boundary to Accounts.
export function Overview({
  report,
  history,
}: {
  report: (status: string, entries: ActivityLine[] | null) => void;
  history: boolean;
}) {
  const me = useMe();
  const state = useHeld(accountSetup, {}, [] as const);
  const held = state.kind === "ready" ? state.held : undefined;
  const { overlap } = useAction(held);
  const owner = me?.kind === "person" && me.owner ? me.person : null;
  useEffect(() => {
    if (!held || !owner) return;
    let live = true;
    async function query(slot: string, action: string) {
      const r = await overlap((c) =>
        held!.plain.configure({ slot, action, value: "" }, c),
      );
      if (r.kind !== "done") throw Error();
      return r.value;
    }
    void (async () => {
      let status = "Unavailable";
      let entries: ActivityLine[] | null = null;
      try {
        const states = await Promise.all(
          slots.map((s) => query(s.id, "status")),
        );
        if (states.every((v) => v === "configured" || v === "empty")) {
          const count = states.filter((v) => v === "configured").length;
          status =
            count === 0
              ? "Not configured"
              : count === states.length
                ? "Configured"
                : `${count} of ${states.length} grants configured`;
        }
        if (history && live) {
          const value = JSON.parse(await query("", "activity"));
          if (Array.isArray(value)) entries = value;
        }
      } catch {}
      if (live) report(status, entries);
    })();
    return () => {
      live = false;
    };
  }, [owner, held, overlap, report, history]);
  return null;
}
