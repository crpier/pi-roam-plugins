import { defineFacet } from "@earendil-works/pi-roam/v1";
import {
  useMe,
  useHeld,
  useAction,
  PiSettings,
  type Held,
} from "@earendil-works/pi-roam/v1/web";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useState, useEffect } from "react";
import { Inbox, type Rows } from "./contract.ts";
import { alerts } from "./plugin.ts";
const read = [] as const;
function Feed({
  held,
  history,
}: {
  held: Held<typeof Inbox, typeof read>;
  history: boolean;
}) {
  const api = held.plain;
  const { run, pending, error } = useAction(api);
  const [rows, set] = useState<Rows>();
  useEffect(() => {
    let live = true;
    async function refresh() {
      const r = await run((ctx) => api.list({}, ctx));
      if (live && r.kind === "done") set(r.value);
    }
    void refresh();
    const timer = setInterval(() => void refresh(), 60000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [api, run]);
  const items = rows?.filter((x) => history || (!x.resolved && !x.ack));
  if (!history && !items?.length) return null;
  return (
    <div style={{ padding: "8px 12px", fontSize: 14, lineHeight: 1.5 }}>
      {history && <strong>Capture notifications</strong>}
      {history && error && <div>Inbox unavailable</div>}
      {history && !error && !items?.length && (
        <div>{rows ? "No incidents" : "Checking…"}</div>
      )}
      {items?.map((x) => (
        <div key={x.id} style={{ paddingBlock: 5 }}>
          <strong>
            {x.resolved ? "Resolved" : x.ack ? "Acknowledged" : "Attention"}
          </strong>{" "}
          ·{" "}
          {x.kind === "capture.silent"
            ? "No Raccoon Capture contact for 3 hours. Check your private network and automatic sync."
            : "Capture alert"}
          {history && (
            <div>
              {new Date(x.opened * 1000).toLocaleString()}
              {x.resolved
                ? " → " + new Date(x.resolved * 1000).toLocaleString()
                : ""}
            </div>
          )}
          {!x.ack && !x.resolved && (
            <button
              style={{ marginInlineStart: 8, textDecoration: "underline" }}
              disabled={pending}
              onClick={async () => {
                const r = await run((ctx) => api.ack({ id: x.id }, ctx));
                if (r.kind === "done") set(r.value);
              }}
            >
              Acknowledge
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
function View({ history }: { history: boolean }) {
  const me = useMe();
  const owner = me?.kind === "person" && me.owner;
  const h = useHeld(Inbox, owner ? {} : undefined, read);
  if (!owner || h.kind === "loading") return null;
  if (h.kind === "failed" || h.kind === "unavailable")
    return history ? <div>Inbox unavailable</div> : null;
  return <Feed held={h.held} history={history} />;
}
function Active() {
  return <View history={false} />;
}
function History() {
  return <View history={true} />;
}
export default defineFacet((_host, self) => {
  composerPart(self, {
    slot: "below",
    part: alerts.id("alert"),
    component: Active,
  });
  self.contribute(PiSettings, [
    {
      slot: "this-pi",
      part: alerts.id("history"),
      order: 20,
      component: History,
    },
  ]);
});
