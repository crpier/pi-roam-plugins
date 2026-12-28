"""Normalize bounded YouTube CSV exports without extracting paths or following URLs."""

import csv
import io
import re
import zipfile
from collections import Counter
from datetime import UTC, datetime
from pathlib import PurePosixPath
from unicodedata import normalize

from portability import MAX, check


def key(s):
    return re.sub("[^a-z0-9]", "", s.casefold())


def title(s):
    return " ".join(normalize("NFC", s).split())[:320]


def timestamp(s):
    if not s:
        return None
    t = datetime.fromisoformat(s.replace(" UTC", "+00:00"))
    check(t.tzinfo, "missing timestamp offset")
    return t.astimezone(UTC).isoformat()


def identifier(s, pattern):
    check(re.fullmatch(pattern, s), "invalid identifier")
    return s


def parse(parts):
    channels, lists, files = {}, {}, []
    subs = meta = False
    total = entries = expanded = 0
    for part in parts:
        with zipfile.ZipFile(io.BytesIO(part)) as archive:
            entries += len(archive.infolist())
            expanded += sum(f.file_size for f in archive.infolist())
            check(entries <= 5000 and expanded <= MAX, "expanded catalog limit")
            for f in archive.infolist():
                if not f.filename.lower().endswith(".csv"):
                    continue
                stem = title(PurePosixPath(f.filename).stem)
                with archive.open(f) as stream:
                    rows = csv.reader(
                        io.TextIOWrapper(stream, encoding="utf-8-sig", newline=""),
                        strict=True,
                    )
                    fields = [key(v) for v in next(rows, [])]
                    check(fields, "missing CSV header")
                    # Playlist metadata includes hundreds of numbered translation fields.
                    check(len(fields) <= 1024, "catalog column limit")
                    if "playlistid" in fields and (
                        "playlisttitle" in fields or "playlisttitleoriginal" in fields
                    ):
                        kind = "playlist"
                        meta = True
                    elif "channelid" in fields and (
                        "channeltitle" in fields or "channelname" in fields
                    ):
                        kind = "channel"
                        subs = True
                    elif "videoid" in fields and {
                        "timeadded",
                        "playlistvideocreationtimestamp",
                        "timeaddedutc",
                    }.intersection(fields):
                        kind = "items"
                        items = []
                        # Membership files use <title>-videos.csv; strip only the
                        # final literal suffix (it can also occur in the title).
                        files.append((stem.removesuffix("-videos"), items))
                    else:
                        check(False, "unknown catalog CSV layout")
                    for row in rows:
                        if not row:
                            continue
                        total += 1
                        check(
                            total <= 100000 and len(row) == len(fields),
                            "catalog row limit or shape",
                        )
                        d = dict(zip(fields, (v.strip() for v in row)))
                        if kind == "channel":
                            cid = identifier(d["channelid"], r"UC[A-Za-z0-9_-]{22}")
                            channels[cid] = {
                                "channel_id": cid,
                                "channel": title(
                                    d.get("channeltitle") or d.get("channelname", "")
                                ),
                            }
                        elif kind == "playlist":
                            pid = identifier(d["playlistid"], r"[A-Za-z0-9_-]{2,100}")
                            name = title(
                                d.get("playlisttitleoriginal")
                                or d.get("playlisttitle", "")
                            )
                            check(pid not in lists, "duplicate playlist ID")
                            lists[pid] = {
                                "playlist": pid,
                                "title": name,
                                "basis": "metadata",
                                "items": None,
                            }
                        else:
                            items.append(
                                {
                                    "video": identifier(
                                        d["videoid"], r"[A-Za-z0-9_-]{11}"
                                    ),
                                    "added": timestamp(
                                        d.get("timeadded")
                                        or d.get("timeaddedutc")
                                        or d.get("playlistvideocreationtimestamp")
                                    ),
                                }
                            )
    check(subs and (meta or files), "missing subscription or playlist CSV")
    # Google can key item files by title instead of ID. Keep ambiguous files
    # separate rather than silently attaching videos to the wrong playlist.
    by_title = {}
    for p in lists.values():
        by_title.setdefault(p["title"], []).append(p)
    names = Counter(name for name, _ in files)
    for i, (name, items) in enumerate(files):
        candidates = by_title.get(name, [])
        if name in lists and names[name] == 1:
            target = lists[name]
            basis = "id"
        elif len(candidates) == 1 and names[name] == 1:
            target = candidates[0]
            basis = "unique_title"
        else:
            pid = "file:" + str(i + 1)
            target = lists[pid] = {"playlist": pid, "title": name, "items": None}
            basis = "filename_only"
        check(target["items"] is None, "duplicate playlist mapping")
        target.update(items=items, basis=basis)
    return {"subscriptions": list(channels.values()), "playlists": list(lists.values())}
