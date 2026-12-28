import { Button } from "@earendil-works/elanor-react";
import { Activity } from "./approval-form.tsx";
import { Permissions } from "./permissions.tsx";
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
      const value =
        action === "begin" ? (field.current?.value.trim() ?? "") : "";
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
  const disabled = pending || !api;
  return (
    <div style={{ padding: 16, overflowWrap: "anywhere" }}>
      <RowNote>
        Public video URLs go to Supadata. Automatic AI transcription can cost
        credits. Owner-only sessions with the tool enabled can use the key. Pi
        Secrets protects credentials, not cached results. Only use a trusted Pi.
      </RowNote>
      <Activity />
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
            <strong>Configured</strong>
            <p>
              Test checks the Supadata account endpoint only. No video is
              submitted.
            </p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
              <Button disabled={disabled} onClick={() => void act("test")}>
                Test connection
              </Button>
              <Button
                hierarchy="secondary"
                disabled={disabled}
                onClick={() => void act("remove")}
              >
                Disconnect
              </Button>
            </div>
            <Permissions slot="key" />
            <RowNote>
              Ready cached transcripts do not require a paid request.
            </RowNote>
          </>
        ) : status !== "empty" ? (
          status
        ) : (
          <>
            <input
              aria-label="Supadata API key"
              style={{
                width: "100%",
                boxSizing: "border-box",
                padding: 10,
                marginBlock: 12,
              }}
              ref={field}
              type="password"
              autoComplete="off"
            />
            <Button disabled={disabled} onClick={() => void act("begin")}>
              Save key
            </Button>
          </>
        )}
        <p role="status">{pending ? "Working…" : message}</p>
      </fieldset>
      <RowNote>
        Disconnect removes local access, not stored transcripts, pending charges
        or the provider's key.
      </RowNote>
    </div>
  );
}
