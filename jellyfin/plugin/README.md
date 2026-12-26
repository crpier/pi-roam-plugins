# Jellyfin

Owner-only, read-only media searches and playback estimates. Set up the [observer and private reader](../README.md) first. No API key goes into Pi. Session opt-out hides tools; it does not stop the collector or isolate the socket from trusted Pi shell code. Sharing a previously private thread may expose old results. The model sees requested results.

## Activity windows

For an explicit owner activity request, call `tools.raccoon__jellyfin__tools__timeline({start:"2026-06-01T10:00:00+03:00",end:"2026-06-01T12:00:00+03:00"})`. Read JSON in `data`. Requires the matching reader. Approximate movie and episode playback, split at observed pauses. Running intervals extend to the next observation or session end, capped at 90 seconds after a check-in. An open session ends at the last snapshot for this query. Zero-duration sightings are not proof of watch time. Inspect `coverage.gaps` (first ten), `more_gaps`, `before_collection` and `after_snapshot`. Set `JELLYFIN_ZONE` on the reader for local display. Display defaults to UTC.

Use the same instants for other enabled sources. Use explicit offsets or Z (up to millisecond precision); resolve each endpoint separately on daylight-saving transitions. Start inclusive, end exclusive, maximum 31 elapsed days. Pass `next` as `offset` until null (20 rows per page, independent snapshots). `start` and `end` are full intervals; `overlap_start`, `overlap_end` and `overlap_ms` describe the part inside the window. Keep concurrent events separate; do not infer attention or inactivity, save results to memory, or query unrelated sources.
