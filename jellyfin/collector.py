"""Standalone Jellyfin observer. No HTTP listener, raw payload logs or model calls."""

import asyncio
import fcntl
import json
import os
import re
import time
from pathlib import Path
from urllib.parse import urlsplit

import aiohttp

import store

SOURCE_ERRORS = (
    aiohttp.ClientError,
    TimeoutError,
    ValueError,
    TypeError,
    KeyError,
    AttributeError,
    OverflowError,
)


def now():
    return int(time.time())


def origin(value):
    url = urlsplit(value)
    if (
        not url.hostname
        or url.username is not None
        or url.query
        or url.fragment
        or url.path not in ("", "/")
    ):
        raise ValueError("expected server origin")
    if url.scheme != "https" and not (
        url.scheme == "http" and url.hostname in ("localhost", "127.0.0.1", "::1")
    ):
        raise ValueError("use HTTPS or loopback")
    return value.rstrip("/")


async def reject_redirect(*args):
    raise ValueError("unexpected redirect")


async def fetch(http, path, **params):
    async with http.get(path, params=params, allow_redirects=False) as response:
        if response.status != 200:
            raise ValueError("request failed")
        data = bytearray()
        async for part in response.content.iter_chunked(65536):
            data.extend(part)
            if len(data) > 16_000_000:
                raise ValueError("oversized response")
        return json.loads(data)


async def catalog(http, user):
    result = {}
    total = None
    while True:
        page = await fetch(
            http,
            "/Items",
            userId=user,
            startIndex=len(result),
            limit=100,
            recursive="true",
            sortBy="SortName",
            sortOrder="Ascending",
            includeItemTypes=",".join(store.TYPES),
            enableTotalRecordCount="true",
            enableImages="false",
            enableUserData="true",
            fields="Genres,People,ProviderIds,OriginalTitle,DateCreated",
            collapseBoxSetItems="false",
            isMissing="false",
        )
        count = page["TotalRecordCount"]
        if (
            type(count) != int
            or not 0 <= count <= 50000
            or (total is not None and count != total)
            or page.get("StartIndex", len(result)) != len(result)
        ):
            raise ValueError("catalog shifted")
        total = count
        rows = page["Items"]
        if not isinstance(rows, list) or len(result) + len(rows) > total:
            raise ValueError("page overflow")
        for row in rows:
            key, body = store.project(row)
            if key in result:
                raise ValueError("duplicate item")
            result[key] = body
        if len(result) == total:
            return result
        if not rows:
            raise ValueError("incomplete page")


class Observer:
    def __init__(self, http, db, user):
        self.http = http
        self.db = db
        self.user = user
        self.refresh = asyncio.Event()
        self.poll = asyncio.Event()
        self.seq = 0

    async def library(self):
        while True:
            self.refresh.clear()
            try:
                rows = await catalog(self.http, self.user)
                store.sync_catalog(self.db, rows, now())
                period = 21600
            except SOURCE_ERRORS as e:
                with self.db:
                    store.put(self.db, "catalog_status", type(e).__name__)
                period = 300
            # Coalesce bursts from library scans and repeated progress saves.
            await asyncio.sleep(60)
            try:
                await asyncio.wait_for(self.refresh.wait(), period - 60)
            except TimeoutError:
                pass

    def snapshot(self, rows):
        if store.sessions(self.db, rows, self.user, now()):
            self.refresh.set()
        self.seq += 1

    async def reconcile(self):
        while True:
            self.poll.clear()
            before = self.seq
            try:
                rows = await fetch(self.http, "/Sessions")
                # A WebSocket update received during the GET is newer evidence.
                if before == self.seq:
                    self.snapshot(rows)
                with self.db:
                    store.healthy(self.db, "poll", now())
            except SOURCE_ERRORS as e:
                store.gap(self.db, "poll", now(), type(e).__name__)
                last = int(store.get(self.db, "sessions_at") or now())
                if now() - last > 90 or store.get(self.db, "sessions_at") is None:
                    store.gap(self.db, "sessions", last, "no snapshots")
            try:
                await asyncio.wait_for(self.poll.wait(), 60)
            except TimeoutError:
                pass

    async def listen(self):
        delay = 2
        while True:
            try:
                async with self.http.ws_connect(
                    "/socket", heartbeat=25, max_msg_size=8_000_000
                ) as ws:
                    await ws.send_json(
                        {"MessageType": "SessionsStart", "Data": "0,10000"}
                    )
                    self.poll.set()
                    self.refresh.set()
                    with self.db:
                        store.healthy(self.db, "socket", now())
                    async for message in ws:
                        if message.type != aiohttp.WSMsgType.TEXT:
                            continue
                        payload = message.json()
                        kind = payload["MessageType"]
                        delay = 2
                        if kind == "Sessions":
                            self.snapshot(payload["Data"])
                            with self.db:
                                store.put(self.db, "socket_snapshot_at", now())
                        elif kind == "LibraryChanged":
                            self.refresh.set()
                        elif kind == "UserDataChanged":
                            data = payload.get("Data") or {}
                            if (
                                not data.get("UserId")
                                or store.guid(data["UserId"]) == self.user
                            ):
                                self.refresh.set()
                        elif kind == "ForceKeepAlive":
                            await ws.send_json({"MessageType": "KeepAlive"})
            except (
                aiohttp.ClientError,
                TimeoutError,
                ValueError,
                TypeError,
                KeyError,
                AttributeError,
                OSError,
                OverflowError,
            ):
                pass
            store.gap(self.db, "socket", now(), "disconnected")
            await asyncio.sleep(delay)
            delay = min(120, delay * 2)


async def main():
    os.umask(0o077)
    base = origin(os.environ["JELLYFIN_URL"])
    user = store.guid(os.environ["JELLYFIN_USER_ID"])
    directory = Path(os.environ["STATE_DIRECTORY"])
    lock = (directory / "collector.lock").open("a")
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    key = (Path(os.environ["CREDENTIALS_DIRECTORY"]) / "api-key").read_text().strip()
    if not re.fullmatch("[a-zA-Z0-9._-]{16,256}", key):
        raise ValueError("invalid credential")
    trace = aiohttp.TraceConfig()
    trace.on_request_redirect.append(reject_redirect)
    async with aiohttp.ClientSession(
        base_url=base,
        headers={
            "Authorization": f'MediaBrowser Client="Pi Observer", Device="Collector", DeviceId="pi-jellyfin-observer", Version="0.1.0", Token="{key}"'
        },
        timeout=aiohttp.ClientTimeout(total=20),
        cookie_jar=aiohttp.DummyCookieJar(),
        trace_configs=[trace],
    ) as http:
        server = (await fetch(http, "/System/Info/Public"))["Id"]
        if not server:
            raise ValueError("server identity required")
        db = store.opened(
            directory / "media.sqlite", store.encode([base, server, user])
        )
        os.chmod(directory / "media.sqlite", 0o640)
        start = now()
        with db:
            if not store.get(db, "since"):
                store.put(db, "since", start)
        for channel in ("sessions", "socket", "poll"):
            store.gap(
                db,
                channel,
                int(store.get(db, "sessions_at") or start),
                "collector startup",
            )
        observer = Observer(http, db, user)
        try:
            async with asyncio.TaskGroup() as tasks:
                for task in (observer.library, observer.reconcile, observer.listen):
                    tasks.create_task(task())
        finally:
            db.close()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except Exception as e:  # noqa: BLE001 - never emit private responses or headers
        raise SystemExit("Collector stopped: " + type(e).__name__) from None
