export const feeds = [
  {
    id: "status",
    label: "Watch history",
    api: "Data Portability",
    views: ["status", "history", "channels", "exports", "timeline"],
    counts: {
      video_events: "events",
      distinct_videos: "distinct videos",
      imports: "exports",
    },
    empty: "YouTube history not initialized; no export available",
  },
  {
    id: "catalog",
    label: "Playlists and subscriptions",
    api: "Data Portability",
    views: ["catalog", "playlists", "items", "subscriptions"],
    counts: {
      subscriptions: "subscriptions",
      playlist_records: "playlists",
      entries: "entries",
    },
    empty: "YouTube catalog not initialized; no snapshot available",
  },
  {
    id: "likes_status",
    label: "Liked videos",
    api: "YouTube Data API",
    views: ["likes_status", "likes", "video"],
    counts: { videos: "videos", with_metadata: "with metadata" },
    empty: "YouTube likes not initialized",
  },
] as const;
export type Feed = (typeof feeds)[number];
export function feedFor(view: unknown) {
  return feeds.find((f) => f.views.some((v) => v === view));
}
export function summarize(feed: Feed, raw: string) {
  // Status replies can include free-form provider diagnostics. Keep only fixed
  // labels, validated counts and normalized timestamps, never raw rows/errors.
  const unavailable = {
    state: "Unavailable",
    asOf: null,
    counts: [] as string[],
    capped: false,
  };
  try {
    const result = JSON.parse(raw);
    if (result.error === feed.empty)
      return { ...unavailable, state: "No import yet" };
    const c = result.coverage;
    if (result.error || !c || !Array.isArray(result.rows)) return unavailable;
    const stamp = feed.id === "status" ? c.through : c.as_of;
    const asOf =
      typeof stamp === "string" && Number.isFinite(Date.parse(stamp))
        ? new Date(stamp).toISOString()
        : null;
    const row = result.rows[0];
    const counts = Object.entries(feed.counts).flatMap(([k, label]) =>
      Number.isSafeInteger(row?.[k]) && row[k] >= 0
        ? [`${row[k].toLocaleString("en-US")} ${label}`]
        : [],
    );
    const state =
      c.phase === "reauthorize"
        ? "Reconnect required"
        : c.phase === "pending"
          ? "Import pending"
          : c.phase === "retry"
            ? "Retry pending"
            : c.phase === "ready" && !c.issue
              ? c.stale === true
                ? "Stale"
                : asOf &&
                    c.stale === false &&
                    counts.length === Object.keys(feed.counts).length
                  ? "Current"
                  : "Unavailable"
              : "Needs attention";
    return {
      state,
      asOf,
      counts,
      capped: feed.id === "likes_status" && c.possibly_capped === true,
    };
  } catch {
    return unavailable;
  }
}
// The socket activates a sandbox for each projection. Switching from Accounts
// to the standalone panel must not close a running reader's stdout. Share only
// in-flight aggregate projections; never persist results or share policy state.
export function syncStatus(
  query: ReturnType<typeof import("./read.ts").reader>,
) {
  async function collect() {
    const results = [];
    for (const feed of feeds) {
      const raw = await query(
        { view: feed.id },
        async () => {},
        AbortSignal.timeout(30000),
      ).catch(() => "{}");
      results.push(summarize(feed, raw));
    }
    return results;
  }
  let inFlight: ReturnType<typeof collect> | undefined;
  return () =>
    (inFlight ??= collect().finally(() => {
      inFlight = undefined;
    }));
}
