import { useEffect, useRef, useState } from "react";
import {
  useMe,
  useHeld,
  useAction,
  RowNote,
} from "@earendil-works/pi-roam/v1/web";
import { accountSetup } from "./contract.ts";
export function Setup() {
  const me = useMe();
  return me?.kind === "person" && me.owner ? (
    <Owner key={me.person} />
  ) : (
    <RowNote>Owner required.</RowNote>
  );
}
function Owner() {
  const state = useHeld(accountSetup, {}, [] as const),
    held = state.kind === "ready" ? state.held : undefined,
    api = held?.plain;
  const { run, overlap, pending } = useAction(held);
  const field = useRef<HTMLInputElement>(null);
  const [status, set] = useState("loading"),
    [message, note] = useState("");
  useEffect(() => {
    if (!api) return;
    let live = true;
    void overlap((c) =>
      api.configure({ slot: "key", action: "status", value: "" }, c),
    ).then((r) => {
      if (live) set(r.kind === "done" ? r.value : "unavailable");
    });
    return () => {
      live = false;
    };
  }, [api, overlap]);
  async function act(action: string) {
    if (!api) return;
    note("");
    try {
      const value = field.current?.value.trim() ?? "";
      if (field.current) field.current.value = "";
      if (!value && action === "begin") {
        note("Enter a Supadata API key.");
        return;
      }
      const r = await run((c) =>
        api.configure({ action, value, slot: "key" }, c),
      );
      if (r.kind !== "done") throw Error();
      const v = r.value;
      if (v === "configured" || v === "empty") set(v);
      else note(v);
    } catch {
      note("Setup unavailable. Reopen settings.");
    }
  }
  return (
    <div style={{ padding: 16 }}>
      <RowNote>
        Public video URLs go to Supadata. Automatic AI transcription can cost
        credits. Owner-only sessions with the tool enabled can use the key. Pi
        Secrets protects credentials, not cached results. Only use a trusted Pi.
      </RowNote>
      <fieldset
        disabled={pending || !api}
        style={{
          padding: 12,
          border: "1px solid currentColor",
          borderRadius: 8,
          minWidth: 0,
        }}
      >
        <legend>Supadata API key</legend>
        {status === "configured" ? (
          <>
            Configured ·{" "}
            <button onClick={() => void act("remove")}>Disconnect</button>
          </>
        ) : status !== "empty" ? (
          status
        ) : (
          <>
            <input
              aria-label="Supadata API key"
              style={{ maxWidth: "100%" }}
              ref={field}
              type="password"
              autoComplete="off"
            />
            <button onClick={() => void act("begin")}>Save key</button>
          </>
        )}
        <p role="status">{message}</p>
      </fieldset>
      <RowNote>
        Disconnect removes local access, not stored transcripts, pending charges
        or the provider's key.
      </RowNote>
    </div>
  );
}
