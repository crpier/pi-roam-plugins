# Health Connect

Owner-only sessions inherit the nearest Health switch. Sharing access blocks new reads, not earlier transcript results. The selected model can see requested health results. No scheduled model calls. The trusted Pi OS user can also request projections outside the UI.

## Activity windows

For an explicit owner activity request, call `tools.raccoon__health__tools__timeline({start:"2026-06-01T10:00:00+03:00",end:"2026-06-01T12:00:00+03:00"})`. Read JSON in `data`. Requires the matching reader. Exercise and sleep sessions only. Sleep bounds may include awake time. Check `baseline_complete` and `receiver_contact_age_min`; neither proves complete coverage. Set `HEALTH_ZONE` on the reader for local display. Display defaults to UTC.

Use the same instants for other enabled sources. Use explicit offsets or Z (up to millisecond precision); resolve each endpoint separately on daylight-saving transitions. Start inclusive, end exclusive, maximum 31 elapsed days. Pass `next` as `offset` until null (20 rows per page, independent snapshots). `start` and `end` are full intervals; `overlap_start`, `overlap_end` and `overlap_ms` describe the part inside the window. Keep concurrent events separate; do not infer attention or inactivity, save results to memory, or query unrelated sources.
