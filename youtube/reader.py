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

from exclusions import filter_catalog, fingerprints, ignored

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
    if fingerprints():
        # Filter before grouping, counting, sorting and pagination, including
        # old history databases predating an exclusion policy.
        db.create_function("kept", 1, lambda vid: not ignored(vid))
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
    events = "(SELECT * FROM events WHERE kept(video))" if fingerprints() else "events"
    if view == "status":
        result["rows"] = [
            dict(
                db.execute(
                    f"SELECT count(*) AS video_events,count(DISTINCT video) AS distinct_videos,(SELECT count(*) FROM exports) AS imports FROM {events}"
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
        sql = f"SELECT channel,count(*) AS events,count(DISTINCT video) AS videos FROM {events} WHERE channel IS NOT NULL GROUP BY channel ORDER BY events DESC,channel"
    else:
        sql = f"SELECT at_ms,video,title,channel,kind FROM {events} "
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


CATALOG_VIEWS = {
    "catalog": set(),
    "playlists": {"q", "offset"},
    "items": {"playlist", "q", "offset"},
    "subscriptions": {"q", "offset"},
}


def catalog_query(db, req):
    from vault import read_snapshot

    view = req["view"]
    q = req.get("q", "")
    offset = req.get("offset", 0)
    if (
        set(req) - {"view"} - CATALOG_VIEWS[view]
        or type(offset) != int
        or not 0 <= offset <= 100000
        or not isinstance(q, str)
        or len(q) > 160
    ):
        raise ValueError
    state = db.execute("SELECT phase,through,latest,due,note FROM control").fetchone()
    through = state["through"]
    coverage = {
        "phase": state["phase"],
        "issue": state["note"],
        "as_of": stamp(through),
        "last_success": stamp(state["latest"]),
        "next_attempt": stamp(state["due"])
        if state["phase"] in ("ready", "pending", "archived")
        else None,
        "stale": through is None or not 0 <= time.time() - through <= 93600,
    }
    result = {
        "source": "youtube.private_playlists+subscriptions",
        "zone": ZONE.key,
        "coverage": coverage,
        "rows": [],
        "next": None,
    }
    latest = db.execute(
        "SELECT sha FROM captures WHERE imported IS NOT NULL ORDER BY rowid DESC LIMIT 1"
    ).fetchone()
    if not latest:
        if view != "catalog":
            result["error"] = "No published catalog snapshot yet"
        return result
    snapshot = filter_catalog(read_snapshot(db, latest["sha"]))
    playlists = snapshot["playlists"]
    subscriptions = snapshot["subscriptions"]
    if view == "catalog":
        result["rows"] = [
            {
                "subscriptions": len(subscriptions),
                "playlist_records": len(playlists),
                "membership_files": sum(p["items"] is not None for p in playlists),
                "entries": sum(len(p["items"] or []) for p in playlists),
                "snapshots": db.execute(
                    "SELECT count(*) FROM captures WHERE imported IS NOT NULL"
                ).fetchone()[0],
            }
        ]
        return result
    if view == "subscriptions":
        rows = subscriptions
    elif view == "playlists":
        rows = (
            {
                "playlist": p["playlist"],
                "title": p["title"],
                "basis": p["basis"],
                "entries": len(p["items"]) if p["items"] is not None else None,
            }
            for p in playlists
        )
    else:
        pid = req["playlist"]
        if not isinstance(pid, str) or len(pid) > 100:
            raise ValueError
        rows = next((p["items"] for p in playlists if p["playlist"] == pid), None)
        if rows is None:
            return {
                **result,
                "error": "Playlist membership unavailable in latest snapshot",
            }
    count = 0
    for data in rows:
        if q and not any(
            q.casefold() in v.casefold() for v in data.values() if isinstance(v, str)
        ):
            continue
        count += 1
        if count <= offset:
            continue
        if len(result["rows"]) >= 20 or len(json.dumps([result, data])) > 16000:
            result["next"] = offset + len(result["rows"])
            break
        result["rows"].append(data)
    return result


def serve(path):
    line = sys.stdin.buffer.readline(4097)
    if len(line) > 4096 or not line.endswith(b"\n"):
        raise ValueError
    req = json.loads(line)
    fingerprints()
    if req["view"] == "index":
        from video_index import project

        return project(path, req, stamp)
    if req["view"] == "issues":
        from likes import issues

        return issues(path.parent / "likes", req)
    if req["view"] in ("likes_status", "likes", "video"):
        from likes import project

        return project(path.parent / "likes", req, stamp)
    catalog = req["view"] in CATALOG_VIEWS
    if catalog:
        path = path.with_name("catalog.sqlite")
        if not path.exists():
            return {"error": "YouTube catalog not initialized; no snapshot available"}
    if not path.exists():
        return {"error": "YouTube history not initialized; no export available"}
    with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA trusted_schema=OFF")
        db.execute("PRAGMA query_only=ON")
        db.execute("PRAGMA temp_store=MEMORY")
        db.execute("BEGIN")
        return catalog_query(db, req) if catalog else query(db, req)


if __name__ == "__main__":
    try:
        print(json.dumps(serve(Path(sys.argv[1])), allow_nan=False))
    except Exception:  # noqa: BLE001
        print('{"error":"Invalid request or unavailable YouTube history"}')
