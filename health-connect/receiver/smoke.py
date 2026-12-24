"""Run the Kotlin wire client against a disposable loopback receiver."""

import os
import socket
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
import uvicorn
from .server import create_app


def main():
    with tempfile.TemporaryDirectory() as tmp, socket.socket() as sock:
        db = Path(tmp) / "smoke.sqlite"
        sock.bind(("127.0.0.1", 0))
        sock.listen()
        server = uvicorn.Server(
            uvicorn.Config(
                create_app(db, "fixture-" * 6), access_log=False, log_level="critical"
            )
        )
        thread = threading.Thread(
            target=server.run, kwargs={"sockets": [sock]}, daemon=True
        )
        thread.start()
        try:
            for _ in range(100):
                if server.started:
                    break
                time.sleep(0.05)
            if not server.started:
                raise RuntimeError("receiver failed to start")
            subprocess.run(
                [
                    sys.argv[1] if len(sys.argv) > 1 else "gradle",
                    ":core:test",
                    "--tests",
                    "*WireRoundTrip",
                    "--rerun-tasks",
                ],
                cwd="android",
                check=True,
                env={**os.environ, "FIXTURE_PORT": str(sock.getsockname()[1])},
                timeout=180,
            )
        finally:
            server.should_exit = True
            thread.join(10)
        with sqlite3.connect(db) as conn:
            assert conn.execute(
                "select count(*) from hc_step_interval_current"
            ).fetchone() == (1,)
            assert conn.execute(
                "select count(*) from hc_step_aggregate_bucket_current"
            ).fetchone() == (1,)
            assert conn.execute(
                "select status,current_token from hc_sync_state"
            ).fetchone() == ("changes", "after")
            assert conn.execute(
                "select count(*) from hc_sleep_session_current"
            ).fetchone() == (1,)
            assert conn.execute(
                "select count(*) from hc_sleep_stage_current"
            ).fetchone() == (1,)
            assert conn.execute(
                "select is_deleted from hc_sleep_session order by version_id"
            ).fetchall() == [(0,), (1,), (0,)]
        print("Android core → loopback receiver → SQLite verified")


if __name__ == "__main__":
    main()
