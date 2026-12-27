"""Current Liked videos and metadata. No retained Data API history, playback or transcript requests."""

import fcntl
import json
import os
import re
import time
from pathlib import Path
from urllib.parse import urlencode

from exclusions import fingerprints, ignored
from portability import LIKES_SCOPE, Failure, access, check, instant, request
from vault import seal, unseal

DAY = 86400
API = "youtube.googleapis.com"
VIDEO = r"[A-Za-z0-9_-]{11}"
CONTEXT = "youtube.likes.v1"


def get(token, resource, part, fields, **params):
    args = {"part": part, "fields": fields, **params}
    return request(API, "/youtube/v3/" + resource + "?" + urlencode(args), token=token)


def membership(token, playlist):
    page = {}
    tokens = set()
    rows = {}
    omitted = 0
    reported = None
    for _ in range(120):
        result = get(
            token,
            "playlistItems",
            "snippet,contentDetails",
            "nextPageToken,pageInfo(totalResults),items(snippet(publishedAt,resourceId/videoId),contentDetails(videoPublishedAt))",
            playlistId=playlist,
            maxResults=50,
            **page,
        )
        count = result["pageInfo"]["totalResults"]
        check(type(count) is int and count >= 0, "invalid page count")
        if reported is None:
            reported = count
        check(count == reported, "playlist changed during sync")
        for item in result["items"]:
            snippet = item["snippet"]
            vid = snippet["resourceId"].get("videoId")
            if not vid:
                omitted += 1
                continue
            check(
                re.fullmatch(VIDEO, vid) and vid not in rows,
                "invalid or duplicate playlist item",
            )
            added = snippet.get("publishedAt")
            published = item.get("contentDetails", {}).get("videoPublishedAt")
            if added:
                instant(added)
            rows[vid] = {
                "video": vid,
                "playlist_at": added,
                "possible_fallback": bool(added and added == published),
            }
        nxt = result.get("nextPageToken")
        if not nxt:
            check(len(rows) + omitted >= min(5000, reported), "incomplete playlist")
            return rows, reported, omitted
        check(nxt not in tokens, "repeated page token")
        tokens.add(nxt)
        page = {"pageToken": nxt}
    raise Failure("playlist page limit")


def enrich(token, rows, previous, now):
    missing = []
    for vid, row in rows.items():
        cached = previous.get(vid, {}).get("details")
        if cached and 0 <= now - cached["fetched"] < 14 * DAY:
            row["details"] = cached
        else:
            missing.append(vid)
    for i in range(0, len(missing), 50):
        ids = missing[i : i + 50]
        result = get(
            token,
            "videos",
            "snippet,contentDetails,topicDetails,status",
            "items(id,snippet(title,description,channelTitle,channelId,publishedAt,categoryId),contentDetails(duration),topicDetails(topicCategories),status(privacyStatus))",
            id=",".join(ids),
        )
        for video in result["items"]:
            vid = video["id"]
            check(vid in ids and "details" not in rows[vid], "invalid metadata result")
            s = video["snippet"]
            rows[vid]["details"] = {
                "title": s["title"],
                "description": s.get("description", ""),
                "channel": s.get("channelTitle"),
                "channel_id": s.get("channelId"),
                "published": s.get("publishedAt"),
                "duration": video.get("contentDetails", {}).get("duration"),
                "category_id": s.get("categoryId"),
                "privacy": video.get("status", {}).get("privacyStatus"),
                "topics": [
                    url.rsplit("/", 1)[-1].replace("_", " ")
                    for url in video.get("topicDetails", {}).get("topicCategories", [])
                ],
                "fetched": now,
            }
    return len(missing)


def collect(token, old, now):
    channels = get(
        token,
        "channels",
        "contentDetails",
        "items(id,contentDetails/relatedPlaylists/likes)",
        mine="true",
    )["items"]
    check(len(channels) == 1, "choose one YouTube channel")
    owner = channels[0]["id"]
    playlist = channels[0]["contentDetails"]["relatedPlaylists"]["likes"]
    check(
        owner and playlist and (not old or old["owner"] == owner),
        "channel mismatch or missing likes",
    )
    rows, total, omitted = membership(token, playlist)
    # Validate upstream completeness before filtering. Never ask for an
    # excluded video's details, even when the previous cache has expired.
    excluded = [vid for vid in rows if ignored(vid)]
    for vid in excluded:
        del rows[vid]
    previous = old.get("rows", {})
    fetched = enrich(token, rows, previous, now)
    for vid, row in rows.items():
        prior = previous.get(vid)
        if "details" not in row and (
            not prior or "details" in prior or prior.get("metadata_issue")
        ):
            row["metadata_issue"] = True
    return {
        "as_of": now,
        "owner": owner,
        "reported": max(0, total - len(excluded)),
        "possibly_capped": total >= 5000,
        "omitted": omitted,
        "requested": fetched,
        "rows": rows,
    }


def atomic(path, data):
    temp = path.with_suffix(".tmp")
    with temp.open("wb") as out:
        out.write(data)
        os.fchmod(out.fileno(), 0o640)
        out.flush()
        os.fsync(out.fileno())
    temp.replace(path)
    fd = os.open(path.parent, os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def load(path, now):
    if not path.exists():
        return {}
    raw = unseal(path.read_bytes(), CONTEXT)
    state = json.loads(raw)
    if not 0 <= now - state["as_of"] < 6 * DAY:
        return {}
    if fingerprints():
        rows = state["rows"]
        before = len(rows)
        state["rows"] = {vid: row for vid, row in rows.items() if not ignored(vid)}
        if len(state["rows"]) != before:
            state.setdefault("possibly_capped", state["reported"] >= 5000)
            state["reported"] = max(
                0, state["reported"] - (before - len(state["rows"]))
            )
            state["requested"] = min(state["requested"], len(state["rows"]))
    return state


def issues(folder, req):
    """Owner UI only. Join local transcript failures to current titles on read.

    Never persist a second copy of metadata. Unlisted URLs never leave the Pi
    for lookups. The input is a bounded set of canonical IDs, not URLs.
    """
    ids, offset = req.get("videos", []), req.get("offset", 0)
    if (
        set(req) - {"view", "videos", "offset"}
        or type(offset) is not int
        or not 0 <= offset <= 1000000
        or not isinstance(ids, list)
        or len(ids) > 20
        or any(not re.fullmatch(VIDEO, v) for v in ids)
    ):
        raise ValueError
    status = folder / "likes.json"
    result = {"rows": [], "titles": {}, "total": 0, "problem": ""}
    if not status.exists():
        return result
    now = int(time.time())
    info = json.loads(status.read_text())
    if info["phase"] != "ready":
        result["problem"] = "Likes sync failed: " + info["phase"]
    elif now - info["attempt"] > 26 * 3600:
        result["problem"] = "Likes sync overdue"
    elif info.get("omitted"):
        result["problem"] = "YouTube omitted video IDs from likes sync"
    if not ids and info.get("missing") == 0:
        return result
    state = load(folder / "likes.enc", now)
    if not state:
        result["problem"] = result["problem"] or "Likes cache unavailable"
        return result
    rows = state["rows"]
    missing = [v for v, r in rows.items() if r.get("metadata_issue")]
    result["rows"] = missing[offset : offset + 20]
    result["total"] = len(missing)
    for v in ids:
        title = rows.get(v, {}).get("details", {}).get("title")
        if title:
            result["titles"][v] = title[:120]
    return result


def sync(folder, grant, now):
    path = folder / "likes.enc"
    path.with_suffix(".tmp").unlink(missing_ok=True)
    phase = "ready"
    issue = None
    counts = {}
    try:
        if path.exists() and path.stat().st_mtime <= now - 6 * DAY:
            path.unlink()
        check(grant.get("scope") == LIKES_SCOPE, "wrong scope")
        old = load(path, now)
        token = access(grant, LIKES_SCOPE)
        result = collect(token, old, now)
        data = json.dumps(result, ensure_ascii=False, separators=(",", ":")).encode()
        check(len(data) <= 32 * 1024**2, "metadata size limit")
        atomic(path, seal(data, CONTEXT))
        counts = {
            "missing": sum(
                bool(r.get("metadata_issue")) for r in result["rows"].values()
            ),
            "omitted": result["omitted"],
        }
    except Exception as exc:  # noqa: BLE001
        issue = str(exc) if isinstance(exc, Failure) else type(exc).__name__
        phase = "retry"
        if issue.startswith("invalid_grant:") or issue == "wrong scope":
            path.unlink(missing_ok=True)
            phase = "reauthorize"
    atomic(
        folder / "likes.json",
        json.dumps({"phase": phase, "issue": issue, "attempt": now, **counts}).encode(),
    )


def project(folder, req, stamp):
    allowed = {"likes_status": set(), "likes": {"q", "offset"}, "video": {"video"}}
    view = req["view"]
    q = req.get("q", "")
    offset = req.get("offset", 0)
    if (
        set(req) - {"view"} - allowed[view]
        or type(offset) != int
        or not 0 <= offset <= 10000
        or not isinstance(q, str)
        or len(q) > 160
    ):
        raise ValueError
    status = folder / "likes.json"
    if not status.exists():
        return {"error": "YouTube likes not initialized"}
    now = int(time.time())
    state = load(folder / "likes.enc", now)
    coverage = json.loads(status.read_text())
    coverage["attempt"] = stamp(coverage["attempt"])
    result = {
        "source": "YouTube Data API: Liked videos",
        "coverage": coverage,
        "rows": [],
        "next": None,
    }
    if not state:
        if view != "likes_status":
            result["error"] = "No current likes cache"
        return result
    rows = state["rows"]
    coverage.update(
        as_of=stamp(state["as_of"]),
        stale=now - state["as_of"] > 26 * 3600,
        possibly_capped=state.get("possibly_capped", state["reported"] >= 5000),
        omitted=state["omitted"],
    )
    if view == "likes_status":
        result["rows"] = [
            {
                "videos": len(rows),
                "with_metadata": sum("details" in r for r in rows.values()),
                "metadata_requested": state["requested"],
                "reported": state["reported"],
            }
        ]
        return result
    if view == "video":
        vid = req["video"]
        check(re.fullmatch(VIDEO, vid), "invalid video")
        rows = {vid: rows[vid]} if vid in rows else {}
    matched = 0
    for row in rows.values():
        item = row.copy()
        item.pop("metadata_issue", None)
        details = item.pop("details", None)
        item["metadata_available"] = details is not None
        if details:
            item.update(details)
            item["fetched"] = stamp(details["fetched"])
            if view == "likes":
                item.pop("description")
        if (
            q
            and q.casefold()
            not in " ".join(
                [
                    row["video"],
                    *(
                        (details or {}).get(k) or ""
                        for k in ("title", "description", "channel", "channel_id")
                    ),
                    *((details or {}).get("topics", [])),
                ]
            ).casefold()
        ):
            continue
        matched += 1
        if matched <= offset:
            continue
        if view == "video" and "description" in item:
            item["description_truncated"] = len(item["description"]) > 1000
            item["description"] = item["description"][:1000]
        if len(result["rows"]) >= 20 or len(json.dumps([result, item])) > 19000:
            check(result["rows"], "oversized record")
            result["next"] = offset + len(result["rows"])
            break
        result["rows"].append(item)
    return result


def main():
    os.umask(0o077)
    fingerprints()
    folder = Path(os.environ["STATE_DIRECTORY"]) / "likes"
    folder.mkdir(mode=0o750, exist_ok=True)
    os.chmod(folder, 0o750)
    with (folder / "likes.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        grant = json.loads(
            (Path(os.environ["CREDENTIALS_DIRECTORY"]) / "oauth").read_text()
        )
        sync(folder, grant, int(time.time()))


if __name__ == "__main__":
    try:
        main()
    except Exception:  # noqa: BLE001
        raise SystemExit("YouTube likes unavailable") from None
