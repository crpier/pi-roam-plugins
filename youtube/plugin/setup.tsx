import { useEffect, useState } from "react";
import { Button } from "@earendil-works/elanor-react";
import {
  useAction,
  useHeld,
  useMe,
  RowNote,
} from "@earendil-works/pi-roam/v1/web";
import { setup } from "./contract.ts";
import { feeds, type summarize } from "./feeds.ts";
import type { ActivityLine } from "./review.ts";
type State = ReturnType<typeof summarize> & {
  revision: string;
  enabled: boolean;
};
type Props = {
  report: (status: string, entries: ActivityLine[] | null) => void;
  history: boolean;
};
function useStatus(overview?: Props) {
  const me = useMe();
  const person = me?.kind === "person" && me.owner ? me.person : null;
  const state = useHeld(setup, {}, [] as const),
    held = state.kind === "ready" ? state.held : undefined;
  const { overlap, run, pending } = useAction(held);
  const [rows, set] = useState<State[] | null>();
  const [summary, show] = useState<{
    values: number[];
    limited: boolean;
  } | null>();
  async function count() {
    if (!held) return;
    try {
      const r = await run((c) => held.plain.overlap({}, c));
      show(r.kind === "done" ? JSON.parse(r.value) : null);
    } catch {
      show(null);
    }
  }
  const [revision, refresh] = useState(0);
  const report = overview?.report,
    history = overview?.history;
  useEffect(() => {
    if (!held || !person) return;
    let live = true;
    void (async () => {
      let items: State[] | null = null,
        entries: ActivityLine[] | null = null;
      try {
        const status = await overlap((c) => held.plain.status({}, c));
        if (status.kind === "done") items = JSON.parse(status.value);
        if (history && live) {
          const result = await overlap((c) => held.plain.activity({}, c));
          if (result.kind === "done") entries = JSON.parse(result.value);
        }
      } catch {}
      if (live) {
        set(items);
        report?.(
          items
            ? `${items.filter((i) => i.state === "Current").length} of ${feeds.length} feeds current`
            : "Unavailable",
          entries,
        );
      }
    })();
    return () => {
      live = false;
    };
  }, [person, held, overlap, report, history, revision]);
  async function toggle(i: number, enabled: boolean) {
    show(undefined);
    const item = rows?.[i];
    if (!held || !item || !rows) return;
    try {
      const res = await run((c) =>
        held.plain.access(
          {
            feed: feeds[i]!.id,
            revision: item.revision,
            mode: enabled ? "allow" : "deny",
          },
          c,
        ),
      );
      if (res.kind !== "done") throw Error();
      const next = JSON.parse(res.value);
      set(rows.map((v, j) => (j === i ? { ...v, ...next } : v)));
    } catch {
      set(null);
    }
  }
  return {
    rows,
    summary,
    count,
    disabled: !held || pending || rows === undefined,
    toggle,
    refresh: () => {
      show(undefined);
      set(undefined);
      refresh((n) => n + 1);
    },
  };
}
export function Overview(props: Props) {
  useStatus(props);
  return null;
}
export function Setup() {
  const me = useMe();
  return me?.kind === "person" && me.owner ? (
    <Owner key={me.person} />
  ) : (
    <RowNote>Owner required.</RowNote>
  );
}
function Owner() {
  const { rows, disabled, toggle, refresh, summary, count } = useStatus();
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "minmax(0,1fr)",
        gap: 14,
        padding: 16,
        overflowWrap: "anywhere",
      }}
    >
      <RowNote>
        These three feeds sync separately. Refresh checks local imports only,
        not Google sign-in. It never starts an export or requests a transcript.
      </RowNote>
      <Button hierarchy="secondary" disabled={disabled} onClick={refresh}>
        Refresh sync status
      </Button>
      {rows && rows.every((r) => r.enabled) && (
        <section>
          <Button
            disabled={disabled}
            hierarchy="secondary"
            onClick={() => void count()}
          >
            {summary ? "Refresh video overlap" : "Show video overlap"}
          </Button>
          {summary === null && (
            <p role="status">
              Index unavailable. All three imports are required.
            </p>
          )}
          {summary && (
            <>
              <dl>
                {[
                  "Distinct videos",
                  "Activity and likes",
                  "Activity and playlists",
                  "Likes and playlists",
                  "All three",
                ].map((label, i) => (
                  <div
                    key={label}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      gap: 12,
                      marginBlock: 6,
                    }}
                  >
                    <dt>{label}</dt>
                    <dd style={{ margin: 0 }}>
                      <strong>{summary.values[i]?.toLocaleString()}</strong>
                    </dd>
                  </div>
                ))}
              </dl>
              <RowNote>
                Pairs include videos present in all three. Activity is not proof
                of completion.
                {summary.limited
                  ? " Some imports are stale or incomplete."
                  : ""}
              </RowNote>
            </>
          )}
        </section>
      )}
      {!rows ? (
        <p role="status">
          {rows === null
            ? "Could not load settings. Refresh before making changes."
            : "Checking local imports…"}
        </p>
      ) : (
        feeds.map((feed, i) => {
          const row = rows[i]!;
          return (
            <section
              key={feed.id}
              style={{
                padding: 14,
                border:
                  "1px solid color-mix(in srgb, currentColor 20%, transparent)",
                borderRadius: 12,
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "baseline",
                  gap: 6,
                  flexWrap: "wrap",
                }}
              >
                <strong>{feed.label}</strong>
                <span>{row.state}</span>
              </div>
              <small>{feed.api}</small>
              {row.counts.length > 0 && <p>{row.counts.join(" · ")}</p>}
              {row.asOf && <p>Through {new Date(row.asOf).toLocaleString()}</p>}
              {row.capped && (
                <p>
                  Google may limit this list to the most recent 5,000 likes.
                </p>
              )}
              {feed.id === "status" && row.state === "No import yet" && (
                <p>
                  Use separate Data Portability consent on your desktop. Choose
                  a 7, 90 or 365 day initial window and 30 or 180 days of
                  access. Activity records do not show watch duration.
                </p>
              )}
              <label
                style={{
                  display: "flex",
                  gap: 8,
                  alignItems: "center",
                  marginTop: 10,
                }}
              >
                <input
                  type="checkbox"
                  disabled={disabled}
                  checked={row.enabled}
                  onChange={(e) => void toggle(i, e.currentTarget.checked)}
                />
                Allow direct requests for {feed.label.toLowerCase()}
              </label>
            </section>
          );
        })
      )}
      <RowNote>
        These switches control agent reads, not collection or Google grants. The
        session’s YouTube switch must also be on. Scheduled reads are blocked.
        Results may enter model and chat history.
      </RowNote>
    </div>
  );
}
