# Health Connect — on demand only

Agent tools → Health Connect → analyze defaults on for owner-only sessions, management off. Local overrides take precedence. No Private flag required. Both workspace and agent sharing lists must show one owner and no other parties except the session’s own agent. Sharing blocks further reads but does not erase prior results. Use `raccoon__health__tools__read({table:"daily",start:"2026-03-01",days:7})` for common questions. Only answer health requests, never automatically add health context or copy results to memory. Results can enter conversation history and the selected model provider. The switch is not OS isolation: any code executing as the trusted pi-roam account can also request these projections. Do not enable on an untrusted multi-user Pi.

For analysis within the same trusted context, from this directory `python3 dataset.py TABLE START DAYS` emits JSON (columns + rows). For Python/SQL, run `python3 -` here:

```python
from dataset import dataset
with dataset('2026-03-01', 28, 'daily', 'sleep') as db:
    print(db.execute('select count(asleep_min),avg(asleep_min) from daily').fetchone())
    print(db.execute('select * from metadata').fetchall())
```

Each projection reads one consistent snapshot of current nondeleted Health Connect records. Separate requests can straddle a sync. SQL runs only on query-only in-memory copies, never the ingestion DB. No notes, routes, device IDs, sync state identifiers, credentials or arbitrary payloads. Do not persist copies. Request 1–31 calendar days forward starting YYYY-MM-DD or today (or use through_today to end today), the configured home zone regardless of travel. Slice longer ranges; 5,000 rows or 512 KB per request, ~24 KB per tool response. `baseline_complete` means initial synchronization finished, not that data is fresh or complete. No rows means unknown. Counts of observations are not estimates of activity. Current day and historical step backfill can be partial.

- `daily`: one row per local date. Session counts and minutes, observed steps and bucket hours, HRV and resting observation counts and medians, pulse sample count and sample-weighted mean/min/max. Overlapping sleep or exercise sessions suppress that duration sum. When relating activity to the following night's sleep join exercise day to the **next** wake day; inspect naps and coverage. Report sample sizes, not causal conclusions.
- `sleep`: one session per wake date entry, including naps. `session_min` is elapsed, `asleep_min` only staged sleeping (2,4,5,6). Awake includes out of bed. Stage gaps/unknown time are unclassified, not sleep. Missing/invalid stages suppress staged totals. Check `unclassified_min` before comparing nights.
- `steps`: canonical Android aggregate buckets by start, never raw overlapping sources. `steps_observed` is a subtotal. `full_step_day` checks continuous coverage of the local day (including DST), not watch wear. Nulls and missing buckets are not zeros.
- `exercise`: start day, elapsed minutes not active time, Android Health Connect type code.
- `pulse`: daily sample-weighted bpm, not resting or time-weighted. `resting`: explicit bpm observations only. `hrv`: observed RMSSD in milliseconds. Timestamps ending `_ms` except RMSSD are Unix milliseconds.

- `nights`: one row per wake date. Use `through_today` with 31 days; compare today against the **preceding** 30, excluding nulls and reporting denominator. The longest session of at least 90 minutes intersecting 00:00–07:00 local is a primary candidate, not a medical label. Check `candidates`, `primary_unclassified_min` and other sessions; inspect `sleep` for naps, shift schedules and split nights. Do not equate no qualifying primary with no recorded sleep. `withdrawn_sessions` counts distinct records now marked deleted by their last known wake date, not evidence that the phone deleted them. Never use withdrawn measurements as current. `receiver_contact_age_min` measures authenticated attempts (null if unavailable), not successful updates. A finished baseline cannot establish watch wear, source completeness or current sync success.

Exercise includes `type_name` alongside `type_code` (AndroidX connect-client 1.1.0-alpha12). Unrecognized codes retain their number with label `unknown`; code 0 means `other workout`.

Use `*_local` ISO timestamps for display and Unix milliseconds for elapsed time. `*_basis` is `recorded` for the supplied endpoint offset, `bucket` for a step aggregate’s single fixed offset (not independent end-zone evidence), or `home_fallback` for the configured home zone at that instant when absent or invalid. Report fallback when relevant. Offsets imply neither location nor current device zone. Calendar days, today, nightly selection and summary grouping remain the configured home zone, so local event dates may differ from day. No primary session means null primary times and bases.

## Health 0.4 — additional series

For the following tables only, `start:"latest"` anchors a 1–31 day window at the most recent current record's start date through today for that particular type. Example: `read({table:"weight",start:"latest",days:31})`. Report dates; a result may be old. This is not a historical scan of measurements in the response. A record can lack a usable value. Nothing returned is not evidence that the metric is zero. Different tables may have different latest dates; use explicit dates for comparisons.

`source_group` distinguishes reporting origins **within a single response** (0 = unknown). Labels aren't stable between calls and do not identify apps or devices. Multiple writers can mirror one measurement. Don't add across groups, deduplicate by matching numbers alone, sum active and total calories, or call these Android priority aggregates.

1. Individual observations: `weight` kg, `height` m, `body_fat` percent, `lean_mass`, `body_water` and `bone_mass` kg, `bmr` estimated basal kcal/day rate (not calories burned during that day), `oxygen` SpO₂ percent, `respiration` breaths/min, `temperature` body °C. Show recorded times and distinguish stale measurements from current ones.
2. Interval summaries: `distance` meters, `elevation` gain meters, `floors` climbed, `active_calories` and `total_calories` burned kcal (not intake). One row per group per home-zone day touched. `observed_*` is a subtotal, **null** for overlapping, invalid or cross-midnight intervals. `boundary` counts intervals needing allocation; do not interpolate. `covered_min` counts the union of interval spans, not watch wear or valid data. Compare with `day_min` (including DST) and check flags. No row means no observations found.
3. Per-record sample summaries: `skin` skin temperature **change** in °C, not absolute temperature; `speed` m/s. Grouped by record start date. Count, minimum, maximum and sample mean of numeric readings with timestamps within the interval. Empty series omitted. These are not time-weighted; don't sum overlapping records.

The Pi tool queues parallel reads per session (up to 32 outstanding). A refused or empty connection retries up to three times, with the session audience and switch rechecked. `data` contains JSON: only a successful `rows: []` means no usable observations for the window. An `error` is not absence. Shorten oversized ranges; retry temporary unavailability later. Direct Python and shell clients should read sequentially. `temperature` means absolute body temperature; `skin` is a separate series of changes, not a substitute measurement.
