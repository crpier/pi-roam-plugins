import { useCallback, useState, type ComponentType } from "react";
import { RowNote } from "@earendil-works/pi-roam/v1/web";
import type { PreferenceSectionProps } from "@earendil-works/pi-roam/v1/web/preferences";
import { Button } from "@earendil-works/elanor-react";
type Line = {
  id: string;
  at: number;
  operation: string;
  rule: string;
  outcome: string;
};
type Snapshot = { status: string; entries: Line[] | null };
type Probe = ComponentType<{
  report: (status: string, entries: Line[] | null) => void;
  history: boolean;
}>;
type Entry = {
  name: string;
  title: string;
  auth: string;
  section: {
    component: ComponentType<PreferenceSectionProps> & { Overview?: Probe };
  };
};
function Service({
  entry,
  open,
  update,
  history,
  snapshot,
}: {
  entry: Entry;
  open: () => void;
  update: (name: string, value: Snapshot) => void;
  history: boolean;
  snapshot?: Snapshot | undefined;
}) {
  const Probe = entry.section.component.Overview;
  const report = useCallback(
    (status: string, entries: Line[] | null) =>
      update(entry.name, { status, entries }),
    [entry.name, update],
  );
  return (
    <>
      {Probe && <Probe report={report} history={history} />}
      <button
        onClick={open}
        style={{
          textAlign: "start",
          padding: 14,
          display: "flex",
          flexWrap: "wrap",
          gap: 10,
          alignItems: "center",
          justifyContent: "space-between",
          borderRadius: 10,
        }}
      >
        <span>
          <strong>{entry.title}</strong>
          <br />
          <small>{entry.auth}</small>
        </span>
        <span>
          {snapshot?.status ?? (Probe ? "Checking…" : "Open settings")} →
        </span>
      </button>
    </>
  );
}
export function Summary({
  entries,
  select,
}: {
  entries: Entry[];
  select: (name: string) => void;
}) {
  const [state, set] = useState<Record<string, Snapshot>>({});
  const [history, show] = useState(false),
    [revision, refresh] = useState(0);
  const [service, filter] = useState(""),
    [operation, choose] = useState("");
  const update = useCallback(
    (name: string, s: Snapshot) => set((prev) => ({ ...prev, [name]: s })),
    [],
  );
  const sources = entries.filter((e) => !service || e.name === service);
  const lines = sources
    .flatMap((e) =>
      (state[e.name]?.entries ?? []).map((line) => ({
        ...line,
        title: e.title,
      })),
    )
    .sort((a, b) => b.at - a.at);
  const visible = lines.filter((e) => !operation || e.operation === operation);
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "minmax(0,1fr)",
        gap: 12,
        padding: 16,
        overflowWrap: "anywhere",
      }}
    >
      <RowNote>
        Configuration is checked locally. Open a service to test its connection
        or change permissions.
      </RowNote>
      {entries.map((entry) => (
        <Service
          key={entry.name + revision}
          entry={entry}
          update={update}
          snapshot={state[entry.name]}
          history={history}
          open={() => select(entry.name)}
        />
      ))}
      <Button
        hierarchy="secondary"
        onClick={() => {
          set({});
          refresh((v) => v + 1);
          show(true);
        }}
      >
        {history ? "Refresh activity" : "Show recent activity"}
      </Button>
      {history && (
        <>
          <RowNote>
            Last 50 calls per service. No messages, event details or video URLs.
          </RowNote>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <select
              aria-label="Service"
              value={service}
              onChange={(e) => {
                filter(e.target.value);
                choose("");
              }}
            >
              <option value="">All services</option>
              {entries.map((e) => (
                <option key={e.name} value={e.name}>
                  {e.title}
                </option>
              ))}
            </select>
            <select
              aria-label="Operation"
              value={operation}
              onChange={(e) => choose(e.target.value)}
            >
              <option value="">All operations</option>
              {[...new Set([...lines.map((e) => e.operation), operation])]
                .filter(Boolean)
                .sort()
                .map((op) => (
                  <option key={op}>{op}</option>
                ))}
            </select>
          </div>
          {sources.map((e) =>
            !state[e.name]?.entries ? (
              <RowNote key={e.name}>
                {e.title}:{" "}
                {state[e.name] || !e.section.component.Overview
                  ? "activity unavailable"
                  : "loading…"}
              </RowNote>
            ) : null,
          )}
          {!visible.length && sources.every((e) => state[e.name]?.entries) && (
            <RowNote>No matching calls.</RowNote>
          )}
          {visible.map((e) => (
            <div key={e.title + e.id}>
              <strong>
                {e.title} · {e.operation}
              </strong>{" "}
              · {e.outcome.replaceAll("_", " ")}
              <br />
              <small>
                {new Date(e.at).toLocaleString()} · {e.rule}
              </small>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
