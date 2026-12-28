"""Local owner-selected video exclusions. No account writes or network calls."""

import hashlib
import os
import re
from functools import cache
from pathlib import Path


@cache
def fingerprints():
    if "YOUTUBE_EXCLUSIONS" not in os.environ:
        return frozenset()
    # Installed as a read-only systemd credential. Missing or corrupt configured
    # exclusions must stop a worker, never silently publish unfiltered results.
    data = (Path(os.environ["CREDENTIALS_DIRECTORY"]) / "ignored-youtube").read_bytes()
    expected, data = data.split(b"\n", 1)
    lines = data.decode("ascii").splitlines()
    if (
        hashlib.sha256(data).hexdigest() != expected.decode("ascii")
        or not lines
        or any(not re.fullmatch("[a-f0-9]{64}", s) for s in lines)
    ):
        raise ValueError("Invalid video exclusions")
    return frozenset(lines)


def ignored(video):
    return hashlib.sha256(("youtube:" + video).encode()).hexdigest() in fingerprints()


def filter_catalog(snapshot):
    for playlist in snapshot["playlists"]:
        if playlist["items"] is not None:
            playlist["items"] = [
                item for item in playlist["items"] if not ignored(item["video"])
            ]
    return snapshot
