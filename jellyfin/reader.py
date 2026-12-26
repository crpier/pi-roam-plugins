"""One fixed projection per connection. No access to Jellyfin or the key."""

import os
import re
from datetime import datetime
from zoneinfo import ZoneInfo
import json
import sqlite3
import sys
import time
import uuid
from pathlib import Path


ZONE = ZoneInfo(os.environ.get("JELLYFIN_ZONE", "UTC"))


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


def timeline(db, status, start, end, offset=0):
    lo, hi = window(start, end, offset)
    # Return window-specific coverage, not just the observer's current health.
    gaps = [
        dict(r)
        for r in db.execute(
            """SELECT channel,start,end,reason FROM gaps
       WHERE start*1000 < ? AND (end IS NULL OR (end>start AND end*1000>?))
       ORDER BY start,id LIMIT 11""",
            (hi, lo),
        )
    ]
    status.update(
        before_collection=lo < status.get("since", status["as_of"]) * 1000,
        after_snapshot=hi > status.get("sessions_at", 0) * 1000,
        gaps=gaps[:10],
        more_gaps=len(gaps) > 10,
    )
    # Collapse adjacent running observations into approximate playing periods.
    # Cap inferred tails at 90s after a check-in. Never infer activity until
    # the current time merely because the previous session was left open.
    periods = db.execute(
        """
    WITH samples AS (
      SELECT o.play,o.seq,o.at,o.paused,o.checkin,
        lead(o.at,1,coalesce(p.ended,p.last_seen)) OVER (PARTITION BY o.play ORDER BY o.seq) AS until_at
      FROM plays p JOIN observations o ON p.id=o.play
      WHERE p.started*1000 < :hi AND coalesce(p.ended,p.last_seen)*1000 >= :lo
    ), running AS (
      SELECT play,seq,at,min(until_at,coalesce(cast(checkin AS INTEGER),at)+90) AS stop
      FROM samples WHERE paused=0 AND until_at>=at
    ), breaks AS (
      SELECT *,CASE WHEN lag(stop) OVER (PARTITION BY play ORDER BY seq)=at THEN 0 ELSE 1 END AS split
      FROM running WHERE stop>=at
    ), grouped AS (
      SELECT *,sum(split) OVER (PARTITION BY play ORDER BY seq) AS segment FROM breaks
    ), spans AS (
      SELECT play,segment,min(at)*1000 AS a,max(stop)*1000 AS b FROM grouped GROUP BY play,segment
    )
    SELECT s.play,s.a,s.b,p.title,json_extract(c.body,'$.SeriesName') AS series,
      json_extract(c.body,'$.ParentIndexNumber') AS season,json_extract(c.body,'$.IndexNumber') AS episode
    FROM spans s JOIN plays p ON p.id=s.play LEFT JOIN catalog c ON c.id=p.item
    WHERE a<:hi AND (b>:lo OR (a=b AND a>=:lo))
    ORDER BY a,b,play,segment LIMIT 21 OFFSET :offset""",
        dict(lo=lo, hi=hi, offset=offset),
    )
    rows = []
    for r in periods:
        if len(rows) == 20:
            break
        rows.append(
            dict(
                kind="playback",
                play=r["play"],
                title=(r["title"] or "unknown")[:120],
                series=(r["series"] or "")[:100] or None,
                season=r["season"],
                episode=r["episode"],
                **span(r["a"], r["b"], lo, hi),
            )
        )
    else:
        return dict(
            source="jellyfin", zone=ZONE.key, coverage=status, rows=rows, next=None
        )
    return dict(
        source="jellyfin", zone=ZONE.key, coverage=status, rows=rows, next=offset + 20
    )


def compact(x):
    return json.dumps(x, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def integer(x, low, high):
    if type(x) != int or not low <= x <= high:
        raise ValueError
    return x


def query(db, req):
    if not isinstance(req, dict):
        raise TypeError
    view = req["view"]
    extra = set(req) - {"view", "offset", "limit"}
    allowed = {
        "status": set(),
        "timeline": {"start", "end"},
        "library": {"q", "kind", "played", "includeMissing", "item"},
        "changes": {"since", "item"},
        "history": {"since", "item"},
        "now": set(),
        "observations": {"play"},
        "gaps": {"since"},
        "daily": {"since"},
    }
    if not extra <= allowed[view]:
        raise ValueError
    limit = integer(req.get("limit", 10), 1, 30)
    offset = integer(req.get("offset", 0), 0, 10000000)
    now = int(time.time())
    since = integer(req.get("since", 0), 0, now + 86400)
    item = uuid.UUID(req["item"]).hex if "item" in req else None
    status = {
        r[0]: r[1]
        for r in db.execute(
            "SELECT key,value FROM meta WHERE key IN ('since','catalog_at','catalog_status','sessions_at','socket_snapshot_at','poll_at','socket_at')"
        )
    }
    for k, value in status.items():
        if k != "catalog_status":
            status[k] = int(value)
    status["open_gaps"] = [
        r[0] for r in db.execute("SELECT channel FROM gaps WHERE end IS NULL")
    ]
    status["as_of"] = now
    status["stale"] = (
        not 0 <= now - status.get("sessions_at", 0) <= 90
        or "sessions" in status["open_gaps"]
    )
    status["catalog_stale"] = (
        status.get("catalog_status") != "ok"
        or not 0 <= now - status.get("catalog_at", 0) <= 21900
    )
    if view == "timeline":
        return timeline(db, status, req["start"], req["end"], offset)
    if view == "status":
        rows = db.execute(
            "SELECT visibility,json_extract(body,'$.Type') AS kind,count(*) AS items FROM catalog GROUP BY 1,2 ORDER BY 1,2"
        )
        return {"coverage": status, "rows": list(map(dict, rows))}
    if view in ("library", "changes") and not status.get("catalog_at"):
        return {"coverage": status, "error": "catalog not synchronized"}
    if view == "now" and status["stale"]:
        return {"coverage": status, "error": "no fresh session snapshot"}
    if view == "library":
        text = req.get("q", "")
        kind = req.get("kind")
        played = req.get("played")
        missing = req.get("includeMissing", False)
        if not isinstance(text, str) or len(text) > 160 or type(missing) != bool:
            raise ValueError
        if "kind" in req and kind not in ("Movie", "Episode", "Series", "Season"):
            raise ValueError
        if "played" in req and type(played) != bool:
            raise ValueError
        db.create_function("matches", 1, lambda s: int(text.casefold() in s.casefold()))
        sql = """SELECT id,first_seen,last_seen,visibility,body FROM catalog
        WHERE (? OR visibility='listed') AND (? IS NULL OR id=?)
        AND (? IS NULL OR json_extract(body,'$.Type')=?)
        AND (? IS NULL OR json_extract(body,'$.UserData.Played')=?)
        AND matches(body) ORDER BY id"""
        args = [missing, item, item, kind, kind, played, played]
    elif view == "changes":
        sql = """SELECT seq,at,item,event,body FROM changes WHERE at>=? AND (? IS NULL OR item=?) ORDER BY seq DESC"""
        args = [since, item, item]
    elif view in ("history", "now"):
        sql = """SELECT p.id AS play,item,title,started,p.last_seen,ended,ending,client,device_type,method,paused,
        round(position,1) AS position_s,checkin,round(estimated,1) AS estimated_s FROM plays p
        WHERE started>=? AND (? IS NULL OR item=?) AND (? OR ended IS NULL) ORDER BY p.id DESC"""
        args = [since, item, item, view == "history"]
    elif view == "daily":
        sql = """SELECT date(at,'unixepoch') AS utc_day,count(distinct play) AS sessions_observed,
          round(sum(credited)/60,2) AS estimated_min,sum(event='jump') AS jumps,
          sum(event IN ('unknown','stale','no_checkin')) AS uncertain_samples
          FROM observations WHERE at>=? GROUP BY 1 ORDER BY 1 DESC"""
        args = [since]
    elif view == "observations":
        sql = """SELECT at,checkin,round(position,1) AS position_s,paused,method,event,round(credited,1) AS estimated_s FROM observations WHERE play=? ORDER BY seq"""
        args = [integer(req["play"], 1, 2**63 - 1)]
    else:
        sql = "SELECT channel,start,end,reason FROM gaps WHERE end IS NULL OR end>=? ORDER BY id DESC"
        args = [since]
    result = {"coverage": status, "rows": [], "next": None}
    for row in db.execute(sql + " LIMIT ? OFFSET ?", (*args, limit + 1, offset)):
        record = dict(row)
        if view == "now":
            stamp = record["checkin"]
            record["checkin_stale"] = stamp is None or not 0 <= now - stamp <= 90
        if record.get("body"):
            record["body"] = json.loads(record["body"])
            if not item:
                record["body"].pop("People", None)
        if (
            len(result["rows"]) == limit
            or len(compact(result)) + len(compact(record)) > 10800
        ):
            if not result["rows"]:
                raise ValueError
            result["next"] = offset + len(result["rows"])
            break
        result["rows"].append(record)
    return result


def serve(path):
    line = sys.stdin.buffer.readline(4097)
    if len(line) > 4096 or not line.endswith(b"\n"):
        raise ValueError
    db = sqlite3.connect(Path(path).resolve().as_uri() + "?mode=ro", uri=True)
    try:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")
        return compact(query(db, json.loads(line)))
    finally:
        db.close()


if __name__ == "__main__":
    try:
        print(serve(sys.argv[1]))
    except Exception:  # noqa: BLE001 - fixed error at the private socket boundary
        print('{"error":"Invalid query or unavailable Jellyfin dataset"}')
