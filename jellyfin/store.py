"""One SQLite writer. Only whitelisted source fields reach disk; clocks are UTC seconds."""

import datetime as dt
import json
import sqlite3
import uuid

SCHEMA = """
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS catalog(id TEXT PRIMARY KEY, first_seen INTEGER, last_seen INTEGER,
  visibility TEXT, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS changes(seq INTEGER PRIMARY KEY, at INTEGER, item TEXT, event TEXT, body TEXT);
CREATE TABLE IF NOT EXISTS plays(id INTEGER PRIMARY KEY, session TEXT, item TEXT, title TEXT,
  started INTEGER, last_seen INTEGER, ended INTEGER, ending TEXT, client TEXT, device_type TEXT,
  method TEXT, paused INTEGER, position REAL, checkin REAL, estimated REAL DEFAULT 0);
CREATE UNIQUE INDEX IF NOT EXISTS current_session ON plays(session) WHERE ended IS NULL;
CREATE TABLE IF NOT EXISTS observations(seq INTEGER PRIMARY KEY, play INTEGER, at INTEGER,
  checkin REAL, position REAL, paused INTEGER, method TEXT, event TEXT, credited REAL);
CREATE INDEX IF NOT EXISTS by_play ON observations(play,seq);
CREATE TABLE IF NOT EXISTS gaps(id INTEGER PRIMARY KEY, channel TEXT, start INTEGER, end INTEGER, reason TEXT);
CREATE UNIQUE INDEX IF NOT EXISTS disconnected ON gaps(channel) WHERE end IS NULL;
"""
TYPES = ("Movie", "Series", "Season", "Episode")


def encode(x):
    return json.dumps(
        x, ensure_ascii=False, allow_nan=False, separators=(",", ":"), sort_keys=True
    )


def guid(value):
    g = uuid.UUID(value)
    if not g.int:
        raise ValueError("empty id")
    return g.hex


def opened(path, identity):
    db = sqlite3.connect(path, timeout=10)
    db.row_factory = sqlite3.Row
    # A read-only process can still open the database after a clean shutdown.
    db.execute("pragma journal_mode=DELETE")
    db.executescript(SCHEMA)
    with db:
        db.execute("INSERT OR IGNORE INTO meta VALUES('identity',?)", (identity,))
        if get(db, "identity") != identity:
            raise ValueError("use a separate database for each server and user")
    return db


def get(db, key):
    row = db.execute("SELECT value FROM meta WHERE key=?", (key,)).fetchone()
    return row[0] if row else None


def put(db, key, value):
    db.execute("INSERT OR REPLACE INTO meta VALUES(?,?)", (key, str(value)))


def project(row):
    if row["Type"] not in TYPES or not row["Name"]:
        raise ValueError("unexpected item")
    body = {
        k: row[k]
        for k in (
            "Name",
            "Type",
            "OriginalTitle",
            "ProductionYear",
            "DateCreated",
            "Genres",
            "RunTimeTicks",
            "SeriesName",
            "SeriesId",
            "IndexNumber",
            "ParentIndexNumber",
        )
        if k in row
    }
    body["ProviderIds"] = {
        k.lower(): v
        for k, v in (row.get("ProviderIds") or {}).items()
        if k.lower() in ("imdb", "tmdb", "tvdb")
    }
    body["People"] = [
        p["Name"]
        for p in (row.get("People") or [])
        if p.get("Type") in ("Actor", "Director") and p.get("Name")
    ][:100]
    user = row.get("UserData") or {}
    body["UserData"] = {
        k: user[k]
        for k in (
            "Played",
            "PlayCount",
            "LastPlayedDate",
            "PlaybackPositionTicks",
            "IsFavorite",
            "Rating",
        )
        if k in user
    }
    return guid(row["Id"]), encode(body)


def sync_catalog(db, items, now):
    # Only called after validating a complete, stable page count. Even then
    # the user's view may be restricted: absence is not a deletion event.
    with db:
        previous = {r["id"]: r for r in db.execute("SELECT * FROM catalog")}
        for key, body in items.items():
            old = previous.pop(key, None)
            if old and old["visibility"] == "listed" and body == old["body"]:
                db.execute("UPDATE catalog SET last_seen=? WHERE id=?", (now, key))
                continue
            event = (
                "added"
                if not old
                else "returned"
                if old["visibility"] != "listed"
                else "updated"
            )
            db.execute(
                "INSERT INTO changes(at,item,event,body) VALUES(?,?,?,?)",
                (now, key, event, body),
            )
            db.execute(
                "INSERT OR REPLACE INTO catalog VALUES(?,?,?,?,?)",
                (key, old["first_seen"] if old else now, now, "listed", body),
            )
        for key, old in previous.items():
            if old["visibility"] == "listed":
                db.execute(
                    "UPDATE catalog SET visibility='not_seen' WHERE id=?", (key,)
                )
                db.execute(
                    "INSERT INTO changes(at,item,event) VALUES(?,?,'not_seen')",
                    (now, key),
                )
        put(db, "catalog_at", now)
        put(db, "catalog_status", "ok")


def gap(db, channel, now, reason):
    with db:
        db.execute(
            "INSERT OR IGNORE INTO gaps(channel,start,reason) VALUES(?,?,?)",
            (channel, now, reason),
        )
        if channel == "sessions":
            db.execute(
                "UPDATE plays SET ended=last_seen,ending='gap' WHERE ended IS NULL"
            )


def healthy(db, channel, now):
    db.execute("UPDATE gaps SET end=? WHERE channel=? AND end IS NULL", (now, channel))
    put(db, channel + "_at", now)


def sample(row):
    state = row.get("PlayState") or {}
    ticks = state.get("PositionTicks")
    pos = ticks / 10_000_000 if type(ticks) is int and ticks >= 0 else None
    stamp = row.get("LastPlaybackCheckIn")
    checkin = None
    if stamp:
        t = dt.datetime.fromisoformat(stamp)
        if t.tzinfo and t.year >= 2000:
            checkin = t.timestamp()
    paused = state.get("IsPaused")
    return (
        checkin,
        pos,
        paused if type(paused) is bool else None,
        state.get("PlayMethod"),
    )


def interval(prev, point, now):
    """Never extrapolate the tail. Compare two distinct client check-ins, not WS arrivals."""
    checkin, pos, paused, _method = point
    if not prev:
        return "start", 0
    if paused != prev["paused"]:
        return ("pause" if paused else "resume" if paused is False else "unknown"), 0
    if paused is not False:
        return "paused" if paused else "unknown", 0
    if None in (checkin, pos, prev["checkin"], prev["position"]):
        return "unknown", 0
    delta = checkin - prev["checkin"]
    advance = pos - prev["position"]
    if delta <= 0:
        return "no_checkin", 0
    if delta > 90 or abs(now - checkin) > 15 or abs(prev["at"] - prev["checkin"]) > 15:
        return "stale", 0
    if abs(delta - advance) > max(3, delta * 0.15):
        return "jump", 0
    return "progress", min(delta, max(0, advance), max(0, now - prev["at"]))


def sessions(db, rows, user, now):
    if not isinstance(rows, list):
        raise TypeError("not a snapshot")
    ended = False
    live = {}
    for r in rows:
        if not r.get("UserId") or uuid.UUID(r["UserId"]).hex != user:
            continue
        item = r.get("NowPlayingItem")
        if not item or item.get("Type") not in ("Movie", "Episode"):
            continue
        if not r["Id"] or r["Id"] in live:
            raise ValueError("ambiguous session")
        live[r["Id"]] = (guid(item["Id"]), item, r, sample(r))
    with db:
        last = get(db, "sessions_at")
        if last and not 0 <= now - int(last) <= 90:
            db.execute(
                "UPDATE plays SET ended=last_seen,ending='gap' WHERE ended IS NULL"
            )
            db.execute(
                "INSERT OR IGNORE INTO gaps(channel,start,reason) VALUES('sessions',?,'sampling gap')",
                (int(last),),
            )
        healthy(db, "sessions", now)
        active = {
            p["session"]: p
            for p in db.execute("SELECT * FROM plays WHERE ended IS NULL")
        }
        for sid, p in list(active.items()):
            if sid not in live or p["item"] != live[sid][0]:
                db.execute(
                    "UPDATE plays SET ended=?,ending=? WHERE id=?",
                    (now, "changed" if sid in live else "absent", p["id"]),
                )
                ended = True
                del active[sid]
        for sid, (key, item, row, point) in live.items():
            checkin, _pos, paused, method = point
            if sid not in active:
                play = db.execute(
                    "INSERT INTO plays(session,item,title,started,client,device_type) VALUES(?,?,?,?,?,?)",
                    (
                        sid,
                        key,
                        item.get("Name"),
                        now,
                        row.get("Client"),
                        row.get("DeviceType"),
                    ),
                ).lastrowid
            else:
                play = active[sid]["id"]
            prev = db.execute(
                "SELECT * FROM observations WHERE play=? ORDER BY seq DESC LIMIT 1",
                (play,),
            ).fetchone()
            event, credit = interval(prev, point, now)
            # Keep each fresh client check-in or transition; ignore simulated one-second ticks.
            if (
                not prev
                or (checkin, paused, method)
                != (prev["checkin"], prev["paused"], prev["method"])
                or now - prev["at"] >= 60
            ):
                db.execute(
                    "INSERT INTO observations(play,at,checkin,position,paused,method,event,credited) VALUES(?,?,?,?,?,?,?,?)",
                    (play, now, *point, event, credit),
                )
            db.execute(
                "UPDATE plays SET last_seen=?,checkin=?,position=?,paused=?,method=?,estimated=estimated+? WHERE id=?",
                (now, *point, credit, play),
            )
    return ended
