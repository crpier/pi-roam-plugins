// Generated from provider-sdk/review-web.tsx by scripts/provider-sdk.mjs. Edit the source.
import { Button } from "@earendil-works/elanor-react";
import { useEffect, useState } from "react";
import type { Static } from "@earendil-works/pi-roam/v1";
import {
  useHeld,
  useAction,
  type RequestFormProps,
} from "@earendil-works/pi-roam/v1/web";
import type { changeRequest, setupContract } from "./review-contract.ts";
import type { ActivityLine } from "./review.ts";
type Consent = ReturnType<typeof changeRequest>;
const button = { borderRadius: 9, minHeight: 38, paddingInline: 14 };
type Props = RequestFormProps<
  Static<Consent["input"]>,
  Static<Consent["answer"]>
>;
export function reviewViews(
  accountSetup: ReturnType<typeof setupContract>,
  {
    titles,
    fields,
  }: { titles: Record<string, string>; fields: Record<string, string> },
) {
  function ApprovalForm(form: Props) {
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
            <strong>
              {Object.hasOwn(titles, details.op)
                ? titles[details.op]
                : details.op}
            </strong>
            <p>
              Review every field. This approval applies only to this change.
            </p>
            <dl>
              {Object.entries(details)
                .filter(([k]) => k !== "op")
                .map(([key, value]) => (
                  <div key={key}>
                    <dt>
                      <strong>
                        {Object.hasOwn(fields, key) ? fields[key] : key}
                      </strong>
                    </dt>
                    <dd
                      style={{ whiteSpace: "pre-wrap", marginInlineStart: 8 }}
                    >
                      <bdi>
                        {typeof value === "string"
                          ? value
                          : JSON.stringify(value)}
                      </bdi>
                    </dd>
                  </div>
                ))}
            </dl>
            <Button
              style={button}
              disabled={form.pending}
              onClick={() =>
                void form.answer({ confirmation: preview.confirmation })
              }
            >
              Allow once
            </Button>{" "}
          </>
        ) : (
          <p>
            {preview === undefined && ["loading", "ready"].includes(state.kind)
              ? "Loading change…"
              : "This change is no longer available."}
          </p>
        )}
        <Button
          style={button}
          hierarchy="secondary"
          disabled={form.pending}
          onClick={() => void form.decline()}
        >
          Don’t allow
        </Button>
        {form.failed && <p role="alert">Could not record your answer.</p>}
      </div>
    );
  }
  function Activity() {
    const state = useHeld(accountSetup, {}, [] as const);
    const held = state.kind === "ready" ? state.held : undefined;
    const { run, pending } = useAction(held);
    const [entries, set] = useState<ActivityLine[] | null>();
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
        <Button
          style={button}
          hierarchy="secondary"
          disabled={pending || !held}
          onClick={() => void refresh()}
        >
          {entries ? "Refresh activity" : "Show recent activity"}
        </Button>
        {entries === null && <p role="alert">Could not load activity.</p>}
        {entries && (
          <>
            <p>
              {entries.length
                ? "Recent calls. No request or response content."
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
  return { ApprovalForm, Activity };
}
