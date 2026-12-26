"""One durable step per invocation. No shell, browser or model involved."""

import fcntl
import hashlib
import io
import json
import os
import re
import sqlite3
import time
import zipfile
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from portability import (
    API,
    MAX,
    Failure,
    access,
    check,
    download,
    instant,
    request,
    stamp,
)

DAY = 86400
INTERVAL = DAY + 600
SCHEMA = """
CREATE TABLE IF NOT EXISTS control (
 id INTEGER PRIMARY KEY CHECK(id=1), grant_id TEXT NOT NULL, phase TEXT NOT NULL, since INTEGER NOT NULL,
 through INTEGER, due INTEGER NOT NULL, note TEXT, job TEXT, lo INTEGER, hi INTEGER,
 submitted INTEGER, latest INTEGER, attempts INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS exports (
 id INTEGER PRIMARY KEY, lo INTEGER NOT NULL, hi INTEGER NOT NULL,
 completed INTEGER NOT NULL, retained INTEGER NOT NULL, skipped INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS events (
 at_ms INTEGER, video TEXT, title TEXT NOT NULL, channel TEXT, kind TEXT,
 first_export INTEGER, last_export INTEGER, PRIMARY KEY(at_ms, video));
CREATE TABLE IF NOT EXISTS versions (
 at_ms INTEGER, video TEXT, export INTEGER, title TEXT, channel TEXT, kind TEXT,
 PRIMARY KEY(at_ms,video,export));
"""


def opened(path, grant):
    db = sqlite3.connect(path, timeout=5)
    os.chmod(path, 0o640)
    db.row_factory = sqlite3.Row
    db.executescript(SCHEMA)
    fingerprint = hashlib.sha256(grant["refresh_token"].encode()).hexdigest()
    with db:
        db.execute(
            "INSERT OR IGNORE INTO control(id,grant_id,phase,since,due) VALUES(1,?,'ready',?,?)",
            (fingerprint, grant["since"], grant["not_before"]),
        )
        # Only a new operator-installed grant resumes expiry. Never retry an ambiguous submission.
        db.execute(
            """UPDATE control SET grant_id=?,phase=CASE WHEN job IS NULL THEN 'ready' ELSE 'pending' END,note=NULL,attempts=0
            WHERE id=1 AND phase='reauthorize' AND grant_id<>?""",
            (fingerprint, fingerprint),
        )
    return db


def label(value, n):
    return " ".join(value.split())[:n] if isinstance(value, str) else ""


def project(row, lo, hi):
    # Keep only direct video activity, never queries, cookies, links or tracking parameters.
    url = row.get("titleUrl")
    if not isinstance(url, str):
        return None
    u = urlsplit(url)
    if u.scheme != "https" or u.netloc not in (
        "youtube.com",
        "www.youtube.com",
        "m.youtube.com",
        "music.youtube.com",
    ):
        return None
    kind = "video"
    if u.path == "/watch":
        video = parse_qs(u.query).get("v", [""])[0]
        if u.hostname == "music.youtube.com":
            kind = "music"
    elif u.path.startswith("/shorts/"):
        video = u.path[8:].rstrip("/")
        kind = "short"
    else:
        return None
    if not re.fullmatch("[a-zA-Z0-9_-]{11}", video):
        return None
    t = instant(row["time"])
    check(lo <= t.timestamp() <= hi, "timestamp outside requested range")
    channel = None
    subs = row.get("subtitles")
    if isinstance(subs, list) and subs and isinstance(subs[0], dict):
        channel = label(subs[0].get("name"), 160) or None
    return (
        int(t.timestamp()) * 1000 + t.microsecond // 1000,
        video,
        label(row.get("title"), 320),
        channel,
        kind,
    )


def archive(raw, lo, hi):
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        files = z.infolist()
        check(
            len(files) < 5000 and sum(f.file_size for f in files) <= MAX,
            "expanded archive limit",
        )
        for f in files:
            if not f.filename.lower().endswith(".json"):
                continue
            records = json.loads(z.read(f))
            if not isinstance(records, list):
                continue
            check(
                not records
                or all(
                    isinstance(r, dict) and "title" in r and "time" in r
                    for r in records
                ),
                "unrecognized activity format",
            )
            yield [project(r, lo, hi) for r in records]


def commit(db, rows, state, completed):
    lo, hi = state["lo"], state["hi"]
    unique = {(row[0], row[1]): row for row in rows if row}
    with db:
        batch = db.execute(
            "INSERT INTO exports(lo,hi,completed,retained,skipped) VALUES(?,?,?,?,?)",
            (lo, hi, completed, len(unique), len(rows) - len(unique)),
        ).lastrowid
        for row in unique.values():
            db.execute(
                """INSERT INTO versions SELECT ?,?,?,?,?,? WHERE NOT EXISTS (
               SELECT 1 FROM events WHERE at_ms=? AND video=? AND title=? AND channel IS ? AND kind=?)""",
                (*row[:2], batch, *row[2:], *row),
            )
            db.execute(
                """INSERT INTO events VALUES(?,?,?,?,?,?,?) ON CONFLICT(at_ms,video) DO UPDATE SET
             title=excluded.title,channel=excluded.channel,kind=excluded.kind,last_export=excluded.last_export""",
                (*row, batch, batch),
            )
        db.execute(
            """UPDATE control SET phase='ready',through=hi,latest=?,note=NULL,attempts=0,
            due=submitted+?,job=NULL,lo=NULL,hi=NULL WHERE id=1""",
            (completed, INTERVAL),
        )


def iso(t):
    return stamp(datetime.fromtimestamp(t, UTC))


def update(db, phase, due, note=None):
    with db:
        db.execute(
            "UPDATE control SET phase=?,due=?,note=?,attempts=attempts+1 WHERE id=1",
            (phase, due, note),
        )


def step(db, grant, now):
    state = db.execute("SELECT * FROM control").fetchone()
    phase = state["phase"]
    if phase in ("blocked", "uncertain", "reauthorize") or now < state["due"]:
        return
    try:
        token = access(grant)
        if phase == "ready":
            lo = max(state["since"], (state["through"] or state["since"]) - 3600)
            hi = now - 60
            check(hi > lo, "invalid clock")
            # Never repeat a possibly accepted initiation after a crash or network error.
            with db:
                db.execute(
                    "UPDATE control SET phase='uncertain',note='check submission',submitted=?,lo=?,hi=?,due=? WHERE id=1",
                    (now, lo, hi, now + INTERVAL),
                )
            phase = "uncertain"
            result = request(
                API,
                "/v1/portabilityArchive:initiate",
                token=token,
                data={
                    "resources": ["myactivity.youtube"],
                    "startTime": iso(lo),
                    "endTime": iso(hi),
                },
            )
            check(
                result.get("accessType") == "ACCESS_TYPE_TIME_BASED",
                "time-based consent required",
            )
            job = result["archiveJobId"]
            check(re.fullmatch(r"[A-Za-z0-9._~-]+", job), "unexpected job format")
            with db:
                db.execute(
                    "UPDATE control SET phase='pending',job=?,note=NULL,due=?,attempts=0 WHERE id=1",
                    (job, now + 60),
                )
            return
        check(phase == "pending", "bad phase")
        check(now - state["submitted"] < 8 * DAY, "job timeout")
        result = request(
            API,
            "/v1/archiveJobs/" + state["job"] + "/portabilityArchiveState",
            token=token,
        )
        if result["state"] == "IN_PROGRESS":
            update(db, "pending", now + min(3600, 120 * 2 ** min(5, state["attempts"])))
            return
        check(result["state"] == "COMPLETE", "job not completed")
        check(
            instant(result["startTime"]).timestamp() == state["lo"]
            and instant(result["exportTime"]).timestamp() == state["hi"],
            "export bounds mismatch",
        )
        urls = result["urls"]
        check(isinstance(urls, list) and 0 < len(urls) <= 8, "unexpected archive count")
        rows = []
        recognized = False
        for url in urls:
            for group in archive(download(url), state["lo"], state["hi"]):
                recognized = True
                rows.extend(group)
                check(len(rows) <= 250000, "activity limit")
        check(recognized, "no supported JSON activity list")
        commit(db, rows, state, int(time.time()))
    except Exception as exc:  # noqa: BLE001
        msg = str(exc) if isinstance(exc, Failure) else type(exc).__name__
        retry = now + min(3600, 300 * 2 ** min(4, state["attempts"]))
        if phase == "uncertain":
            if msg.endswith(":429"):
                update(db, "ready", now + INTERVAL, "rate limited")
            else:
                update(db, "uncertain", now + INTERVAL, msg)
        elif msg.startswith("invalid_grant:") or msg == "wrong scope":
            update(db, "reauthorize", now, msg)
        elif not isinstance(exc, (OSError, TimeoutError)) and not re.search(
            r":(429|5\d\d)$", msg
        ):
            update(db, "blocked", now, msg)
        else:
            update(db, phase, retry, msg)


def main():
    os.umask(0o077)
    folder = Path(os.environ["STATE_DIRECTORY"])
    with (folder / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        grant = json.loads(
            (Path(os.environ["CREDENTIALS_DIRECTORY"]) / "oauth").read_text()
        )
        db = opened(folder / "history.sqlite", grant)
        try:
            step(db, grant, int(time.time()))
        finally:
            db.close()


if __name__ == "__main__":
    try:
        main()
    except Exception:  # noqa: BLE001
        raise SystemExit("YouTube worker unavailable") from None
