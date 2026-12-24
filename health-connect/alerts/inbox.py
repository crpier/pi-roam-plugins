"""One-host, single-owner incident inbox. Never open the health database."""

import json
import os
import sqlite3
import sys
import time
from contextlib import closing
from pathlib import Path

THRESHOLD = 10800
KIND = "capture.silent"


def observe(db, kind, incident, now):
    # A new observation resolves every older incident of this type. Repeated
    # checks of the same incident retain the original date and acknowledgment.
    db.execute(
        "UPDATE incident SET resolved=? WHERE kind=? AND stamp IS NOT ? AND resolved IS NULL",
        (now, kind, incident),
    )
    if incident is not None:
        db.execute(
            "INSERT OR IGNORE INTO incident(kind,stamp,opened) VALUES (?,?,?)",
            (kind, incident, now),
        )


def run(folder, op, now=None, *, source=None):
    now = int(time.time()) if now is None else now
    with closing(sqlite3.connect(folder / "inbox.sqlite", timeout=2)) as db, db:
        db.execute(
            "CREATE TABLE IF NOT EXISTS incident(id INTEGER PRIMARY KEY,kind TEXT NOT NULL,stamp INTEGER NOT NULL,opened INTEGER NOT NULL,ack INTEGER,resolved INTEGER,UNIQUE(kind,stamp))"
        )
        if op == "tick":
            try:
                stamp = ((source or folder) / "last-contact").stat().st_mtime_ns
            except FileNotFoundError:
                if source is None:
                    return "unarmed"
                # Already paired on this host. Allow one grace period from
                # installation even when no further request ever arrives.
                grace = folder / "monitor-started"
                if not grace.exists():
                    grace.touch(mode=0o600)
                stamp = grace.stat().st_mtime_ns
            observe(db, KIND, stamp if now - stamp // 10**9 >= THRESHOLD else None, now)
        elif op.startswith("ack:") and op[4:].isdigit() and len(op) <= 19:
            db.execute(
                "UPDATE incident SET ack=? WHERE id=? AND ack IS NULL AND resolved IS NULL",
                (now, int(op[4:])),
            )
        elif op != "list":
            raise ValueError()
        return [
            dict(id=str(i), kind=k, opened=t, ack=a is not None, resolved=r or 0)
            for i, k, t, a, r in db.execute(
                "SELECT id,kind,opened,ack,resolved FROM incident ORDER BY resolved IS NULL DESC,id DESC LIMIT 20"
            )
        ]


if __name__ == "__main__":
    os.umask(0o077)
    folder = Path(sys.argv[1])
    if sys.argv[2] == "tick":
        run(folder, "tick", source=Path(sys.argv[3]))
    else:
        op = sys.stdin.buffer.readline(64).decode("ascii").strip()
        if op == "list" or op.startswith("ack:"):
            print(json.dumps(run(folder, op)))
