import json, sqlite3, unittest, subprocess
from datetime import date
from unittest.mock import patch
import reader, dataset

DAY = "2026-03-29"
T = reader.midnight(date.fromisoformat(DAY))
H = 3600000


def fixture(db):
    db.executescript(f"""
 create table hc_sync_state(status,token);insert into hc_sync_state values ('changes','SECRET');
 create table hc_sleep_session(version_id,record_uid,end_time,is_deleted);
 create table hc_sleep_session_current(version_id,start_time,end_time,notes);
 insert into hc_sleep_session_current values (1,{T - H},{T + H},'SECRET');
 create table hc_sleep_stage_current(version_id,start_time,end_time,stage);
 insert into hc_sleep_stage_current values (1,{T - H},{T},5),(1,{T},{T + H // 2},1);
 create table hc_step_aggregate_bucket_current(bucket_start,bucket_end,count);
 insert into hc_step_aggregate_bucket_current values ({T},{T + H},0);
 create table hc_exercise_session_current(start_time,end_time,exercise_type);
 insert into hc_exercise_session_current values ({T},{T + H},8);
 create table hc_generic_record_current(record_type,start_time,payload_json);
 insert into hc_generic_record_current values ('heart_rate_variability_rmssd',{T},'{{"heart_rate_variability_millis":25,"notes":"SECRET"}}');
 create table hc_heart_rate_sample_current(time,beats_per_minute);
 insert into hc_heart_rate_sample_current values ({T},80),({T + 23 * H},70);
 """)
    db.execute("alter table hc_generic_record_current add column end_time")
    db.execute("alter table hc_generic_record_current add column origin_id")
    for table in (
        "hc_sleep_session_current",
        "hc_exercise_session_current",
        "hc_generic_record_current",
    ):
        db.execute(f"alter table {table} add column start_zone_offset_seconds")
        db.execute(f"alter table {table} add column end_zone_offset_seconds")
    db.execute(
        "alter table hc_step_aggregate_bucket_current add column zone_offset_seconds"
    )
    db.commit()


class Tests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        fixture(self.db)
        self.addCleanup(self.db.close)

    def generic(self, kind, payload, a=T, b=None, origin=77435):
        self.db.execute(
            "insert into hc_generic_record_current(record_type,start_time,end_time,origin_id,payload_json,start_zone_offset_seconds) values(?,?,?,?,?,?)",
            (kind, a, b, origin, json.dumps(payload), 7200),
        )
        self.db.commit()

    def series(self, table, start=DAY, days=1):
        data = reader.read(self.db, table, start, days)
        self.db.rollback()
        self.assertNotIn("SECRET", json.dumps(data))
        self.assertNotIn("77435", json.dumps(data))
        return [dict(zip(data["columns"], row, strict=True)) for row in data["rows"]]

    def test_sparse(self):
        self.generic(
            "weight", {"weight": {"kilograms": 70.5, "grams": 70500}, "notes": "SECRET"}
        )
        self.generic("weight", {"weight": {"kilograms": True}}, a=T + 1)
        self.generic("weight", {"weight": {"kilograms": "75"}}, a=T + 2)
        self.generic("weight", {"weight": {"kilograms": 75}}, a=T + 3, origin=77)
        rows = self.series("weight", "latest", 31)
        self.assertEqual([r["kg"] for r in rows], [70.5, 75])
        self.assertEqual([r["source_group"] for r in rows], [1, 2])
        self.assertEqual(rows[0]["time_local"], "2026-03-29T00:00:00+02:00")
        self.assertEqual(self.series("oxygen", "latest"), [])
        with self.assertRaises(ValueError):
            self.series("daily", "latest")

    def test_point_units(self):
        for table, kind, payload, column in [
            ("body_fat", "body_fat", {"percentage": {"value": 19}}, "body_fat_pct"),
            ("height", "height", {"height": {"meters": 19}}, "height_m"),
            ("oxygen", "oxygen_saturation", {"percentage": {"value": 19}}, "spo2_pct"),
            (
                "bmr",
                "basal_metabolic_rate",
                {"basal_metabolic_rate": {"kilocalories_per_day": 19}},
                "kcal_per_day",
            ),
            (
                "temperature",
                "body_temperature",
                {"temperature": {"celsius": 19}},
                "temperature_c",
            ),
            ("respiration", "respiratory_rate", {"rate": 19}, "breaths_per_min"),
            ("lean_mass", "lean_body_mass", {"mass": {"kilograms": 19}}, "lean_kg"),
            ("body_water", "body_water_mass", {"mass": {"kilograms": 19}}, "water_kg"),
            ("bone_mass", "bone_mass", {"mass": {"kilograms": 19}}, "bone_kg"),
        ]:
            self.generic(kind, payload)
            self.assertEqual(self.series(table)[0][column], 19)

    def test_interval_sources(self):
        for a, b, v, origin in [
            (T, T + H, 0, 77435),
            (T + H, T + 2 * H, 100, 77435),
            (T, T + H, 70, 99),
            (T + H // 2, T + 2 * H, 60, 99),
        ]:
            self.generic("distance", {"distance": {"meters": v}}, a, b, origin)
        rows = self.series("distance")
        self.assertEqual(len(rows), 2)
        bad, ok = sorted(rows, key=lambda r: -r["overlaps"])
        self.assertIsNone(bad["observed_meters"])
        self.assertEqual(bad["covered_min"], 120)
        self.assertEqual(ok["observed_meters"], 100)
        self.assertEqual(ok["day_min"], 1380)

    def test_midnight_and_invalid(self):
        self.generic(
            "active_calories_burned", {"energy": {"kilocalories": 100}}, T - H, T + H
        )
        for r in self.series("active_calories", "2026-03-28", 2):
            self.assertEqual(r["boundary"], 1)
            self.assertEqual(r["covered_min"], 60)
            self.assertIsNone(r["observed_active_kcal"])
        self.assertEqual(self.series("active_calories")[0]["boundary"], 1)
        self.generic(
            "total_calories_burned", {"energy": {"kilocalories": 0}}, T, T + 23 * H
        )
        self.assertEqual(self.series("total_calories")[0]["observed_total_kcal"], 0)
        self.generic("elevation_gained", {"elevation": {"meters": 2}}, T, T + H)
        self.assertEqual(self.series("elevation")[0]["observed_gain_m"], 2)
        self.generic("floors_climbed", {"floors": -1}, T, T + H)
        self.assertIsNone(self.series("floors")[0]["observed_floors"])

    def test_sample_summaries(self):
        self.generic(
            "skin_temperature",
            {
                "notes": "SECRET",
                "deltas": [
                    {"time": T + i, "delta": {"celsius": v}}
                    for i, v in enumerate([-1, 0, 1])
                ],
            },
            T,
            T + H,
        )
        r = self.series("skin")[0]
        self.assertEqual(
            (r["samples"], r["mean_delta_c"], r["min_delta_c"]), (3, 0, -1)
        )
        self.generic(
            "speed",
            {
                "samples": [
                    {"time": t, "speed": {"meters_per_second": v}}
                    for t, v in [(T, 3), (T + 1, 5), (T + H + 1, 40), (T + 2, False)]
                ]
            },
            T,
            T + H,
        )
        r = self.series("speed")[0]
        self.assertEqual((r["samples"], r["mean_mps"]), (2, 4))

    def test_exercise_labels(self):
        self.db.executemany(
            "insert into hc_exercise_session_current(start_time,end_time,exercise_type) values (?,?,?)",
            [(T, T + H, k) for k in (0, 70, 74, 79, 999)],
        )
        self.db.commit()
        data = reader.read(self.db, "exercise", DAY, 1)
        self.assertEqual(data["columns"][5], "type_name")
        labels = {row[3]: row[5] for row in data["rows"]}
        self.assertEqual(
            [labels[k] for k in (0, 70, 74, 79, 999)],
            [
                "other workout",
                "strength training",
                "pool swimming",
                "walking",
                "unknown",
            ],
        )

    def test_travel(self):
        self.db.executescript(
            "update hc_sleep_session_current set start_zone_offset_seconds=32400,end_zone_offset_seconds=34200;"
        )
        data = reader.read(self.db, "nights", DAY, 2)
        night, missing = data["rows"]
        self.assertEqual(len(night), len(data["columns"]))
        self.assertEqual(
            night[-4:],
            [
                "2026-03-29T06:00:00+09:00",
                "recorded",
                "2026-03-29T08:30:00+09:30",
                "recorded",
            ],
        )
        self.assertEqual(night[5], 30)
        self.assertEqual(missing[-4:], [None] * 4)

    def test_dst(self):
        self.db.executescript(
            f"update hc_exercise_session_current set start_zone_offset_seconds=7200,end_time={T + 4 * H};"
        )
        data = reader.read(self.db, "exercise", DAY, 1)
        row = dict(zip(data["columns"], data["rows"][0], strict=True))
        self.assertEqual(
            (row["start_basis"], row["end_basis"]), ("recorded", "home_fallback")
        )
        self.assertEqual(row["end_local"], "2026-03-29T05:00:00+03:00")
        self.assertEqual(row["duration_min"], 240)

    def test_day(self):
        x = reader.read(self.db, "daily", DAY, 3)
        self.assertNotIn("SECRET", json.dumps(x))
        a, b, c = [dict(zip(x["columns"], r, strict=True)) for r in x["rows"]]
        self.assertEqual(
            (
                a["session_min"],
                a["asleep_min"],
                a["exercise_min"],
                a["median_rmssd_ms"],
            ),
            (120, 60, 60, 25),
        )
        self.assertEqual(
            (a["steps_observed"], b["steps_observed"], a["median_resting_bpm"]),
            (0, None, None),
        )
        self.assertEqual((a["mean_bpm"], b["mean_bpm"], c["mean_bpm"]), (80, 70, None))

    def test_ambiguous(self):
        self.db.executescript(
            "insert into hc_step_aggregate_bucket_current select * from hc_step_aggregate_bucket_current;insert into hc_sleep_stage_current select * from hc_sleep_stage_current;"
        )
        r = reader.read(self.db, "daily", DAY, 1)["rows"][0]
        self.assertEqual(r[3:5], [None, None])

    def test_nights(self):
        self.db.executescript(f"""
        insert into hc_sleep_session_current(version_id,start_time,end_time,notes) values (2,{T + 12 * H},{T + 14 * H},'SECRET');
        insert into hc_sleep_session values(1,'old',{T + 24 * H},0),(2,'old',{T + 25 * H},0),(3,'old',null,1);
        insert into hc_sleep_session values(4,'fixed',{T + 25 * H},0),(5,'fixed',null,1),(6,'fixed',{T + 25 * H},0);
        """)
        data = reader.read(self.db, "nights", DAY, 2)
        a, b = [dict(zip(data["columns"], r, strict=True)) for r in data["rows"]]
        self.assertEqual(
            (
                a["sessions"],
                a["primary_asleep_min"],
                a["other_sessions"],
                a["candidates"],
            ),
            (2, 60, 1, 1),
        )
        self.assertEqual(
            (b["sessions"], b["withdrawn_sessions"], b["primary_asleep_min"]),
            (0, 1, None),
        )
        self.assertNotIn("SECRET", json.dumps(data))

    def test_rolling(self):
        data = reader.read(self.db, "nights", "through_today", 31)
        self.assertEqual(len(data["rows"]), 31)
        self.assertEqual(
            data["rows"][-1][0], reader.datetime.now(reader.ZONE).date().isoformat()
        )

    def test_limits(self):
        for t, n in [
            ("daily", 0),
            ("daily", 32),
            ("daily", True),
            ("hc_sync_state", 1),
            ("select 1", 1),
        ]:
            with self.assertRaises(ValueError):
                reader.read(self.db, t, DAY, n)

    def test_sql(self):
        with patch.object(
            dataset, "fetch", side_effect=lambda *a: reader.read(self.db, *a)
        ):
            db = dataset.dataset(DAY, 1, "sleep")
            self.addCleanup(db.close)
            self.assertEqual(
                db.execute("select deep_min,unclassified_min from sleep").fetchone(),
                (60, 30),
            )
            with self.assertRaises(sqlite3.OperationalError):
                db.execute("delete from sleep")

    def test_wire(self):
        db = sqlite3.connect("fixture.sqlite")
        fixture(db)
        db.close()
        for t in ["daily", "hc_sync_state"]:
            reply = subprocess.check_output(
                ["python3", "reader.py", "fixture.sqlite"],
                input=json.dumps(dict(table=t, start=DAY, days=1)).encode(),
            )
            self.assertNotIn(b"SECRET", reply)
            self.assertEqual("error" in json.loads(reply), t != "daily")
