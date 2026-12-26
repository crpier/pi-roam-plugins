"""One fixed projection per connection. Never accept SQL against telemetry."""

import os
import re
import json, sqlite3, sys, statistics, math
from bisect import bisect_right
from contextlib import closing
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

ZONE = ZoneInfo(os.environ.get("HEALTH_ZONE", "UTC"))
# ExerciseSessionRecord constants from AndroidX connect-client 1.1.0-alpha12.
EXERCISE_TYPES = {
    0: "other workout",
    2: "badminton",
    4: "baseball",
    5: "basketball",
    8: "biking",
    9: "biking stationary",
    10: "boot camp",
    11: "boxing",
    13: "calisthenics",
    14: "cricket",
    16: "dancing",
    25: "elliptical",
    26: "exercise class",
    27: "fencing",
    28: "football american",
    29: "football australian",
    31: "frisbee disc",
    32: "golf",
    33: "guided breathing",
    34: "gymnastics",
    35: "handball",
    36: "high intensity interval training",
    37: "hiking",
    38: "ice hockey",
    39: "ice skating",
    44: "martial arts",
    46: "paddling",
    47: "paragliding",
    48: "pilates",
    50: "racquetball",
    51: "rock climbing",
    52: "roller hockey",
    53: "rowing",
    54: "rowing machine",
    55: "rugby",
    56: "running",
    57: "running treadmill",
    58: "sailing",
    59: "scuba diving",
    60: "skating",
    61: "skiing",
    62: "snowboarding",
    63: "snowshoeing",
    64: "soccer",
    65: "softball",
    66: "squash",
    68: "stair climbing",
    69: "stair climbing machine",
    70: "strength training",
    71: "stretching",
    72: "surfing",
    73: "swimming open water",
    74: "pool swimming",
    75: "table tennis",
    76: "tennis",
    78: "volleyball",
    79: "walking",
    80: "water polo",
    81: "weightlifting",
    82: "wheelchair",
    83: "yoga",
}
INTERVAL = " start_local start_basis end_local end_basis"
FIELDS = {
    "sleep": "day start_ms end_ms session_min asleep_min awake_min light_min deep_min rem_min unclassified_min"
    + INTERVAL,
    "steps": "day start_ms end_ms steps" + INTERVAL,
    "exercise": "day start_ms end_ms type_code duration_min type_name" + INTERVAL,
    "hrv": "day time_ms rmssd_ms time_local time_basis",
    "resting": "day time_ms bpm time_local time_basis",
    "pulse": "day samples mean_bpm min_bpm max_bpm",
}
DAILY_KINDS = tuple(FIELDS)
# Fixed wire names and units. Do not accept client-supplied JSON paths.
POINTS = {
    "weight": ("weight", "weight.kilograms", "kg"),
    "body_fat": ("body_fat", "percentage.value", "body_fat_pct"),
    "height": ("height", "height.meters", "height_m"),
    "bmr": (
        "basal_metabolic_rate",
        "basal_metabolic_rate.kilocalories_per_day",
        "kcal_per_day",
    ),
    "oxygen": ("oxygen_saturation", "percentage.value", "spo2_pct"),
    "lean_mass": ("lean_body_mass", "mass.kilograms", "lean_kg"),
    "body_water": ("body_water_mass", "mass.kilograms", "water_kg"),
    "bone_mass": ("bone_mass", "mass.kilograms", "bone_kg"),
    "respiration": ("respiratory_rate", "rate", "breaths_per_min"),
    "temperature": ("body_temperature", "temperature.celsius", "temperature_c"),
}
AMOUNTS = {
    "distance": ("distance", "distance.meters", "meters"),
    "active_calories": ("active_calories_burned", "energy.kilocalories", "active_kcal"),
    "total_calories": ("total_calories_burned", "energy.kilocalories", "total_kcal"),
    "elevation": ("elevation_gained", "elevation.meters", "gain_m"),
    "floors": ("floors_climbed", "floors", "floors"),
}
SERIES = {
    "skin": ("skin_temperature", "deltas", "delta.celsius", "delta_c"),
    "speed": ("speed", "samples", "speed.meters_per_second", "mps"),
}
EXTRA = {**POINTS, **AMOUNTS, **SERIES}
for name, (_, _, unit) in POINTS.items():
    FIELDS[name] = f"day time_ms {unit} time_local time_basis source_group"
for name, (_, _, unit) in AMOUNTS.items():
    FIELDS[name] = (
        f"day source_group intervals observed_{unit} covered_min day_min overlaps boundary invalid"
    )
for name, (_, _, _, unit) in SERIES.items():
    FIELDS[name] = (
        f"day source_group start_ms end_ms samples mean_{unit} min_{unit} max_{unit}"
        + INTERVAL
    )


def number(v):
    return type(v) in (float, int) and math.isfinite(v)


def expanded(db, table, first, days):
    kind, path, *_ = EXTRA[table]
    if first is None:
        stamp = db.execute(
            "SELECT max(start_time) FROM hc_generic_record_current WHERE record_type=? AND start_time<?",
            (kind, midnight(datetime.now(ZONE).date() + timedelta(days=1))),
        ).fetchone()[0]
        if stamp is None:
            return []
        first = datetime.fromtimestamp(stamp / 1000, ZONE).date() - timedelta(
            days=days - 1
        )
    dates = [first + timedelta(days=i) for i in range(days + 1)]
    edges = list(map(midnight, dates))
    groups = {}

    def source(origin):
        return groups.setdefault(origin, len(groups) + 1) if origin is not None else 0

    rows = []
    if table in AMOUNTS:
        # Only exact, non-overlapping, wholly contained intervals are additive.
        # Include carry-ins even when a caller requested a single day.
        buckets = {}
        for a, b, origin, v, typ in db.execute(
            """SELECT start_time,end_time,origin_id,json_extract(payload_json,?1),json_type(payload_json,?1)
            FROM hc_generic_record_current WHERE record_type=?2 AND start_time<?3 AND (start_time>=?4 OR end_time>?4) ORDER BY start_time,origin_id""",
            ("$." + path, kind, edges[-1], edges[0]),
        ):
            if type(a) is not int:
                continue
            i = max(0, bisect_right(edges, a) - 1)
            valid = (
                type(b) is int
                and b > a
                and number(v)
                and typ in ("integer", "real")
                and v >= 0
            )
            while i < days:
                lo, hi = edges[i : i + 2]
                bucket = buckets.setdefault(
                    (i, source(origin)), [0, 0.0, 0, 0, 0, 0, lo]
                )
                if len(buckets) > 5000:
                    raise ValueError()
                bucket[0] += 1
                if not valid:
                    bucket[5] += 1
                if type(b) is not int or b <= a:
                    break
                if a < lo or b > hi:
                    bucket[4] += 1
                start, end = max(a, lo), min(b, hi)
                if start < bucket[6]:
                    bucket[3] += 1
                bucket[2] += max(0, end - max(bucket[6], start))
                bucket[6] = max(bucket[6], end)
                if valid:
                    bucket[1] += v
                if b <= hi:
                    break
                i += 1
        for (i, group), (n, total, covered, overlap, boundary, bad, _) in sorted(
            buckets.items()
        ):
            rows.append(
                [
                    dates[i].isoformat(),
                    group,
                    n,
                    None if overlap or boundary or bad else round(total, 6),
                    covered / 60000,
                    (edges[i + 1] - edges[i]) / 60000,
                    overlap,
                    boundary,
                    bad,
                ]
            )
        return rows
    for a, b, origin, off, end_off, v, typ in db.execute(
        """SELECT start_time,end_time,origin_id,start_zone_offset_seconds,end_zone_offset_seconds,json_extract(payload_json,?1),json_type(payload_json,?1)
        FROM hc_generic_record_current WHERE record_type=?2 AND start_time>=?3 AND start_time<?4 ORDER BY start_time,origin_id""",
        ("$." + path, kind, edges[0], edges[-1]),
    ):
        day = dates[bisect_right(edges, a) - 1].isoformat()
        if table in POINTS:
            if typ not in ("integer", "real") or not number(v):
                continue
            rows.append([day, a, v, *local(a, off), source(origin)])
        elif typ == "array" and type(b) is int and b > a:
            # Keep summary bounded; never return sample payloads or metadata.
            n, mean, low, high = db.execute(
                """SELECT count(*),avg(json_extract(value,?1)),min(json_extract(value,?1)),max(json_extract(value,?1)) FROM json_each(?2)
                WHERE type='object' AND json_type(value,?1) IN ('integer','real') AND json_type(value,'$.time')='integer' AND json_extract(value,'$.time') BETWEEN ?3 AND ?4""",
                ("$." + SERIES[table][2], v, a, b),
            ).fetchone()
            if n and all(map(number, (mean, low, high))):
                rows.append(
                    [
                        day,
                        source(origin),
                        a,
                        b,
                        n,
                        mean,
                        low,
                        high,
                        *local(a, off),
                        *local(b, end_off),
                    ]
                )
        if len(rows) > 5000:
            raise ValueError()
    return rows


DAILY = "day sleep_sessions session_min asleep_min steps_observed bucket_hours full_step_day exercise_sessions exercise_min hrv_n median_rmssd_ms resting_n median_resting_bpm pulse_n mean_bpm min_bpm max_bpm"


def midnight(d):
    return int(datetime.combine(d, datetime.min.time(), ZONE).timestamp() * 1000)


def local(ms, offset, basis="recorded"):
    if type(offset) is int and abs(offset) <= 18 * 3600:
        zone = timezone(timedelta(seconds=offset))
    else:
        zone, basis = ZONE, "home_fallback"
    return datetime.fromtimestamp(ms / 1000, zone).isoformat(), basis


def sleep(db, lo, hi):
    for key, start, end, a_offset, b_offset in db.execute(
        "SELECT version_id,start_time,end_time,start_zone_offset_seconds,end_zone_offset_seconds FROM hc_sleep_session_current WHERE end_time>=? AND end_time<? ORDER BY end_time",
        (lo, hi),
    ):
        totals = [0] * 7
        last = start
        valid = True
        for a, b, k in db.execute(
            "SELECT start_time,end_time,stage FROM hc_sleep_stage_current WHERE version_id=? ORDER BY start_time",
            (key,),
        ):
            if not last <= a < b <= end or k not in range(8):
                valid = False
                break
            totals[1 if k == 7 else k] += b - a
            last = b
        asleep = sum(totals[i] for i in (2, 4, 5, 6))
        awake = totals[1] + totals[3]
        mins = [asleep, awake, *totals[4:], end - start - asleep - awake]
        yield [
            start,
            end,
            (end - start) / 60000,
            *(
                [x / 60000 for x in mins]
                if valid and asleep + awake
                else [None] * 5 + [(end - start) / 60000]
            ),
            *local(start, a_offset),
            *local(end, b_offset),
        ]


def project(db, day, kind):
    lo, hi = midnight(day), midnight(day + timedelta(days=1))
    if kind == "sleep":
        return list(sleep(db, lo, hi))
    if kind == "pulse":
        n, avg, low, high = db.execute(
            "SELECT count(*),avg(beats_per_minute),min(beats_per_minute),max(beats_per_minute) FROM hc_heart_rate_sample_current WHERE time>=? AND time<?",
            (lo, hi),
        ).fetchone()
        return [[n, round(avg, 2), low, high]] if n else []
    if kind in ("hrv", "resting"):
        name, key = (
            ("heart_rate_variability_rmssd", "heart_rate_variability_millis")
            if kind == "hrv"
            else ("resting_heart_rate", "beats_per_minute")
        )
        return [
            [*row[:2], *local(row[0], row[2])]
            for row in db.execute(
                "SELECT start_time,json_extract(payload_json,?),start_zone_offset_seconds FROM hc_generic_record_current WHERE record_type=? AND start_time>=? AND start_time<? ORDER BY start_time",
                ("$." + key, name, lo, hi),
            )
            if type(row[1]) in (int, float)
        ]
    if kind == "steps":
        return [
            [
                *row[:3],
                *local(row[0], row[3], "bucket"),
                *local(row[1], row[3], "bucket"),
            ]
            for row in db.execute(
                "SELECT bucket_start,bucket_end,count,zone_offset_seconds FROM hc_step_aggregate_bucket_current WHERE bucket_start>=? AND bucket_start<? ORDER BY bucket_start",
                (lo, hi),
            )
        ]
    if kind == "exercise":
        return [
            [
                *row[:4],
                EXERCISE_TYPES.get(row[2], "unknown"),
                *local(row[0], row[4]),
                *local(row[1], row[5]),
            ]
            for row in db.execute(
                "SELECT start_time,end_time,exercise_type,(end_time-start_time)/60000.0,start_zone_offset_seconds,end_zone_offset_seconds FROM hc_exercise_session_current WHERE start_time>=? AND start_time<? ORDER BY start_time",
                (lo, hi),
            )
        ]
    raise ValueError()


def daily(t, day):
    s, b, e, h, r, p = (
        t[k] for k in ("sleep", "steps", "exercise", "hrv", "resting", "pulse")
    )
    lo, hi = midnight(day), midnight(day + timedelta(days=1))

    def separate(events):
        seq = sorted(events)
        return all(x[1] <= y[0] for x, y in zip(seq, seq[1:])) and all(
            x[0] < x[1] for x in seq
        )

    def total(rows, i):
        vals = [x[i] for x in rows if x[i] is not None]
        return round(sum(vals), 2) if vals else None

    def median(rows):
        return statistics.median(x[1] for x in rows) if rows else None

    clean = separate(b) and all(x[1] <= hi for x in b)
    return [
        len(s),
        total(s, 2) if separate(s) else None,
        total(s, 3) if separate(s) and all(x[3] is not None for x in s) else None,
        total(b, 2) if clean else None,
        round(sum(x[1] - x[0] for x in b) / 3600000, 3) if clean else None,
        clean and sum(x[1] - x[0] for x in b) == hi - lo,
        len(e),
        total(e, 3) if separate(e) else None,
        len(h),
        median(h),
        len(r),
        median(r),
        *(p[0] if p else [0, None, None, None]),
    ]


NIGHTS = "day sessions primary_start_ms primary_end_ms primary_asleep_min primary_unclassified_min other_sessions other_asleep_min withdrawn_sessions candidates primary_start_local primary_start_basis primary_end_local primary_end_basis"


def night(db, day):
    lo, hi = midnight(day), midnight(day + timedelta(days=1))
    # Count only a currently withdrawn session, by the last known wake day.
    # Do not return retired measurements or inflate counts for corrected versions.
    withdrawn = db.execute(
        """
      SELECT count(*) FROM hc_sleep_session old
      WHERE old.end_time>=? AND old.end_time<? AND old.is_deleted=0
      AND old.version_id=(SELECT max(v.version_id) FROM hc_sleep_session v WHERE v.record_uid=old.record_uid AND v.is_deleted=0)
      AND (SELECT v.is_deleted FROM hc_sleep_session v WHERE v.record_uid=old.record_uid ORDER BY v.version_id DESC LIMIT 1)=1
    """,
        (lo, hi),
    ).fetchone()[0]
    sessions = list(sleep(db, lo, hi))
    # A heuristic, not a medical classification. Preserve short and split
    # sessions in the detail view rather than calling every daytime sleep a nap.
    cutoff = int(
        datetime.combine(day, datetime.min.time().replace(hour=7), ZONE).timestamp()
        * 1000
    )
    eligible = [s for s in sessions if s[2] >= 90 and s[0] < cutoff and s[1] > lo]
    primary = max(eligible, key=lambda s: s[2], default=None)
    others = [s for s in sessions if s is not primary]
    other_total = (
        sum(x[3] for x in others)
        if others and all(x[3] is not None for x in others)
        else None
    )
    return [
        len(sessions),
        *([primary[0], primary[1], primary[3], primary[8]] if primary else [None] * 4),
        len(others),
        other_total,
        withdrawn,
        len(eligible),
        *(primary[9:] if primary else [None] * 4),
    ]


def read(db, table, start, days):
    if (
        table not in (*FIELDS, "daily", "nights")
        or type(days) != int
        or not 1 <= days <= 31
    ):
        raise ValueError()
    today = datetime.now(ZONE).date()
    if start == "latest" and table in EXTRA:
        first = None
    elif start == "through_today":
        first = today - timedelta(days=days - 1)
    else:
        first = date.fromisoformat(start) if start != "today" else today
    db.execute("BEGIN")
    states = [row[0] for row in db.execute("SELECT status FROM hc_sync_state")]
    rows = expanded(db, table, first, days) if table in EXTRA else []
    if len(rows) > 5000:
        raise ValueError()
    for i in range(0 if table in EXTRA else days):
        d = first + timedelta(days=i)
        values = (
            [night(db, d)]
            if table == "nights"
            else (
                [daily({k: project(db, d, k) for k in DAILY_KINDS}, d)]
                if table == "daily"
                else project(db, d, table)
            )
        )
        rows.extend([[d.isoformat(), *v] for v in values])
        if len(rows) > 5000:
            raise ValueError()
    return dict(
        table=table,
        zone=ZONE.key,
        baseline_complete=states == ["changes"],
        columns=(
            NIGHTS
            if table == "nights"
            else DAILY
            if table == "daily"
            else FIELDS[table]
        ).split(),
        rows=rows,
    )


def window(start, end, offset=0):
    """Half-open instants; require explicit offsets even for local wall times."""

    def instant(s):
        if not isinstance(s, str) or not re.fullmatch(
            r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(?::[0-9]{2}(?:\.[0-9]{1,3})?)?(?:Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])",
            s,
        ):
            raise ValueError("use ISO timestamps with UTC offsets")
        return round(datetime.fromisoformat(s).timestamp() * 1000)

    lo, hi = instant(start), instant(end)
    if (
        not 0 < hi - lo <= 31 * 86400000
        or type(offset) is not int
        or not 0 <= offset <= 10000000
    ):
        raise ValueError("invalid range or offset")
    return lo, hi


def span(start, end, lo, hi):
    def stamp(ms):
        return datetime.fromtimestamp(ms / 1000, ZONE).isoformat()

    a, b = max(start, lo), min(end, hi)
    return dict(
        start=stamp(start),
        end=stamp(end),
        overlap_start=stamp(a),
        overlap_end=stamp(b),
        overlap_ms=b - a,
    )


def timeline(db, start, end, offset=0):
    lo, hi = window(start, end, offset)
    db.execute("BEGIN")
    states = [r[0] for r in db.execute("SELECT status FROM hc_sync_state")]
    # Session bounds, not stage durations: sleep sessions can include awake time.
    rows = []
    for a, b, kind, code in db.execute(
        """
        SELECT start_time,end_time,'exercise',exercise_type FROM hc_exercise_session_current
        WHERE start_time < ? AND end_time > ? AND end_time > start_time
        UNION ALL
        SELECT start_time,end_time,'sleep',NULL FROM hc_sleep_session_current
        WHERE start_time < ? AND end_time > ? AND end_time > start_time
        ORDER BY 1,2,3,4 LIMIT 21 OFFSET ?""",
        (hi, lo, hi, lo, offset),
    ):
        rows.append(
            dict(
                kind=kind,
                title=EXERCISE_TYPES.get(code, "unknown exercise")
                if kind == "exercise"
                else "sleep session",
                **span(a, b, lo, hi),
            )
        )
    return dict(
        source="health-connect",
        zone=ZONE.key,
        baseline_complete=states == ["changes"],
        rows=rows[:20],
        next=offset + 20 if len(rows) > 20 else None,
    )


def serve(path):
    try:
        req = json.loads(sys.stdin.buffer.readline(512))
        with closing(
            sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=2)
        ) as db:
            db.execute("PRAGMA trusted_schema=OFF")
            db.execute("PRAGMA query_only=ON")
            db.execute("PRAGMA temp_store=MEMORY")
            if req.get("table") == "timeline":
                req.pop("table")
                data = timeline(db, **req)
            else:
                data = read(db, **req)
            if len(sys.argv) > 2:
                try:
                    data["receiver_contact_age_min"] = max(
                        0,
                        int(
                            (
                                datetime.now(ZONE).timestamp()
                                - Path(sys.argv[2]).stat().st_mtime
                            )
                            / 60
                        ),
                    )
                except OSError:
                    data["receiver_contact_age_min"] = None
            output = json.dumps(data, allow_nan=False)
            if len(output) > 512000:
                raise ValueError()
    except Exception:
        output = '{"error":"Unavailable or invalid range; try fewer days"}'
    print(output)


if __name__ == "__main__":
    serve(Path(sys.argv[1]))
