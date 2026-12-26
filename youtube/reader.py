"""Read one fixed YouTube projection without API credentials or network."""

import json
import os
import re
import sqlite3
import sys
import time
from contextlib import closing
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

ZONE = ZoneInfo(os.environ.get("YOUTUBE_ZONE", "UTC"))


def stamp(sec):
    return None if sec is None else datetime.fromtimestamp(sec, ZONE).isoformat()


def instant(s):
    if not isinstance(s, str) or not re.fullmatch(
        r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(?::[0-9]{2}(?:\.[0-9]{1,3})?)?(?:Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])",
        s,
    ):
        raise ValueError
    return round(datetime.fromisoformat(s).timestamp() * 1000)


def query(db, req):
    view = req["view"]
    allowed = {
        "status": set(),
        "timeline": {"start", "end", "offset"},
        "history": {"q", "offset"},
        "channels": {"offset"},
        "exports": {"offset"},
    }
    if set(req) - {"view"} - allowed[view]:
        raise ValueError
    offset = req.get("offset", 0)
    if type(offset) != int or not 0 <= offset <= 10000000:
        raise ValueError
    state = db.execute(
        "SELECT phase,since,through,latest,due,note FROM control"
    ).fetchone()
    through = state["through"]
    phase = state["phase"]
    coverage = {
        "phase": phase,
        "issue": state["note"],
        "requested_from": stamp(state["since"]),
        "through": stamp(through),
        "last_success": stamp(state["latest"]),
        "next_attempt": stamp(state["due"]) if phase in ("ready", "pending") else None,
        "stale": through is None or not 0 <= time.time() - through <= 93600,
    }
    result = {
        "source": "youtube",
        "zone": ZONE.key,
        "coverage": coverage,
        "rows": [],
        "next": None,
    }
    if view == "status":
        result["rows"] = [
            dict(
                db.execute(
                    "SELECT count(*) AS video_events,count(DISTINCT video) AS distinct_videos,(SELECT count(*) FROM exports) AS imports FROM events"
                ).fetchone()
            )
        ]
        return result
    if through is None:
        return {**result, "error": "No completed export yet"}
    args = []
    if view == "exports":
        sql = "SELECT lo,hi,completed,retained,skipped FROM exports ORDER BY id DESC"
    elif view == "channels":
        sql = "SELECT channel,count(*) AS events,count(DISTINCT video) AS videos FROM events WHERE channel IS NOT NULL GROUP BY channel ORDER BY events DESC,channel"
    else:
        sql = "SELECT at_ms,video,title,channel,kind FROM events "
        if view == "timeline":
            lo, hi = instant(req["start"]), instant(req["end"])
            if not 0 < hi - lo <= 31 * 86400000:
                raise ValueError
            coverage.update(
                before_collection=lo < state["since"] * 1000,
                after_export=hi > through * 1000,
            )
            sql += "WHERE at_ms>=? AND at_ms<? ORDER BY at_ms,video"
            args = [lo, hi]
        else:
            q = req.get("q", "")
            if not isinstance(q, str) or len(q) > 160:
                raise ValueError
            db.create_function(
                "matches", 1, lambda text: int(q.casefold() in text.casefold())
            )
            sql += "WHERE matches(title||' '||coalesce(channel,'')||' '||video) ORDER BY at_ms DESC,video"
    for row in db.execute(sql + " LIMIT 21 OFFSET ?", (*args, offset)):
        data = dict(row)
        if "at_ms" in data:
            data["at"] = stamp(data["at_ms"] / 1000)
        if view == "exports":
            for k in ("lo", "hi", "completed"):
                data[k] = stamp(data[k])
        if len(result["rows"]) >= 20 or len(json.dumps([result, data])) > 16000:
            if not result["rows"]:
                raise ValueError
            result["next"] = offset + len(result["rows"])
            break
        result["rows"].append(data)
    return result


def serve(path):
    line = sys.stdin.buffer.readline(4097)
    if len(line) > 4096 or not line.endswith(b"\n"):
        raise ValueError
    req = json.loads(line)
    if not path.exists():
        return {"error": "YouTube history not initialized; no export available"}
    with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA trusted_schema=OFF")
        db.execute("PRAGMA query_only=ON")
        db.execute("PRAGMA temp_store=MEMORY")
        db.execute("BEGIN")
        return query(db, req)


if __name__ == "__main__":
    try:
        print(json.dumps(serve(Path(sys.argv[1])), allow_nan=False))
    except Exception:  # noqa: BLE001
        print('{"error":"Invalid request or unavailable YouTube history"}')
