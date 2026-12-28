// Generated from provider-sdk/setup.tsx by scripts/provider-sdk.mjs. Edit the source.
import { GoogleControls } from "./google-controls.tsx";
import { Activity } from "./approval-form.tsx";
import { useEffect, useState } from "react";
import {
  useMe,
  useHeld,
  useAction,
  RowNote,
} from "@earendil-works/pi-roam/v1/web";
import { accountSetup } from "./contract.ts";
import { Permissions } from "./permissions.tsx";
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
          <a
            href="https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=desktop&isAgent=true"
            target="_blank"
            rel="noreferrer"
          >
            Set up Google Personal mode
          </a>
          . Enable the service API and its MCP server in the same project.
          Choose a Desktop OAuth client with AI access enabled and download its
          JSON. Google redirects to 127.0.0.1:{port} on the Pi. On a remote Pi,
          the return page may not load. Paste its address here instead. Use the
          same Google account for every grant in this plugin. Account identity
          is not checked. Finish within five minutes.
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
  async function act(action: string, file?: File, callback = "") {
    if (!api) return;
    note("");
    try {
      let value = action === "finish" ? callback : "";
      if (action === "begin") {
        if (!file || file.size > 16384) {
          note("Select a Desktop client JSON file.");
          return;
        }
        value = await file.text();
        if (!value) {
          note("The selected file is empty.");
          return;
        }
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
        if (
          v !== "Waiting for Google consent." &&
          !v.startsWith("Invalid return URL.")
        )
          link("");
        note(v);
      }
    } catch {
      note("Setup unavailable. Reopen settings.");
    }
  }
  return (
    <GoogleControls
      label={slot.label}
      status={status}
      url={url}
      message={message}
      disabled={pending || !api}
      pending={pending}
      act={act}
    >
      <Permissions slot={slot.id} />
    </GoogleControls>
  );
}
