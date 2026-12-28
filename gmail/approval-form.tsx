import { useEffect, useState } from "react";
import type { Static } from "@earendil-works/pi-roam/v1";
import {
  useHeld,
  useAction,
  type RequestFormProps,
} from "@earendil-works/pi-roam/v1/web";
import type { Consent } from "./approval.ts";
import { accountSetup } from "./contract.ts";

const titles: Record<string, string> = {
  draft: "Save an unsent Gmail draft",
  archive: "Archive this message",
  file: "Apply a label and archive",
  label: "Apply a label",
  unlabel: "Remove a label",
  create: "Create a Gmail label",
  rename: "Rename a Gmail label",
};
const fields: Record<string, string> = {
  id: "Message ID",
  to: "To",
  subject: "Subject",
  body: "Draft text",
  label: "Label ID",
  name: "Label name",
};
type Props = RequestFormProps<
  Static<typeof Consent.input>,
  Static<typeof Consent.answer>
>;
export function ApprovalForm(form: Props) {
  if (!form.canAnswer || form.refreshing) return null;
  return <Preview key={form.input.ticket} {...form} />;
}
function Preview(form: Props) {
  const state = useHeld(accountSetup, {}, [] as const);
  const held = state.kind === "ready" ? state.held : undefined;
  const { overlap } = useAction(held);
  const [preview, set] = useState<{
    raw: string;
    confirmation: string;
    expires: number;
  } | null>();
  useEffect(() => {
    if (!held) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void overlap((c) =>
      held.plain.configure(
        { action: "preview", slot: "", value: form.input.ticket },
        c,
      ),
    )
      .then((r) => {
        if (!live) return;
        const p = r.kind === "done" ? JSON.parse(r.value) : null;
        if (!p || p.expires <= Date.now()) {
          set(null);
          return;
        }
        set(p);
        timer = setTimeout(() => set(null), p.expires - Date.now());
      })
      .catch(() => {
        if (live) set(null);
      });
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [held, form.input.ticket, overlap]);
  const details = preview ? JSON.parse(preview.raw) : null;
  return (
    <div style={{ overflowWrap: "anywhere" }}>
      {preview ? (
        <>
          <strong>{titles[details.op]}</strong>
          <p>Review every field. This approval applies only to this change.</p>
          <dl>
            {Object.entries(details)
              .filter(([k]) => k !== "op")
              .map(([key, value]) => (
                <div key={key}>
                  <dt>
                    <strong>{fields[key] ?? key}</strong>
                  </dt>
                  <dd style={{ whiteSpace: "pre-wrap", marginInlineStart: 8 }}>
                    <bdi>
                      {typeof value === "string"
                        ? value
                        : JSON.stringify(value)}
                    </bdi>
                  </dd>
                </div>
              ))}
          </dl>
          <button
            disabled={form.pending}
            onClick={() =>
              void form.answer({ confirmation: preview.confirmation })
            }
          >
            Allow once
          </button>{" "}
        </>
      ) : (
        <p>
          {preview === undefined && ["loading", "ready"].includes(state.kind)
            ? "Loading change…"
            : "This change is no longer available."}
        </p>
      )}
      <button disabled={form.pending} onClick={() => void form.decline()}>
        Don’t allow
      </button>
      {form.failed && <p role="alert">Could not record your answer.</p>}
    </div>
  );
}
