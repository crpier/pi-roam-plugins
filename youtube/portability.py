"""Bounded Google transport. Never include request details in errors."""

import http.client
import json
from datetime import datetime
from urllib.parse import urlencode, urlsplit

LIKES_SCOPE = "https://www.googleapis.com/auth/youtube.readonly"
SCOPE = "https://www.googleapis.com/auth/dataportability.myactivity.youtube"
CATALOG = ("youtube.private_playlists", "youtube.subscriptions")
CATALOG_SCOPE = " ".join(
    "https://www.googleapis.com/auth/dataportability." + name for name in CATALOG
)
API = "dataportability.googleapis.com"
TOKEN = "oauth2.googleapis.com"
MAX = 32 * 1024**2


class Failure(Exception):
    pass


def check(ok, label):
    if not ok:
        raise Failure(label)


def stamp(dt):
    return dt.isoformat(timespec="seconds").replace("+00:00", "Z")


def instant(s):
    t = datetime.fromisoformat(s)
    if not t.tzinfo:
        raise ValueError
    return t


def request(host, path, *, token=None, data=None, download=False):
    c = http.client.HTTPSConnection(host, timeout=60)
    headers = {}
    if token:
        headers["Authorization"] = "Bearer " + token
    body = None
    if data is not None:
        form = host == TOKEN
        headers["Content-Type"] = (
            "application/x-www-form-urlencoded" if form else "application/json"
        )
        body = urlencode(data) if form else json.dumps(data)
    try:
        c.request("POST" if data is not None else "GET", path, body, headers)
        r = c.getresponse()
        limit = MAX if download else 1024 * 1024
        raw = r.read(limit + 1)
        check(len(raw) <= limit, "response limit")
        if r.status != 200:
            # Never log OAuth bodies, API errors containing identities, or signed URLs.
            labels = [
                "SERVICE_DISABLED",
                "accessNotConfigured",
                "quotaExceeded",
                "dailyLimitExceeded",
                "rateLimitExceeded",
                "BILLING_DISABLED",
                "PERMISSION_DENIED",
                "INVALID_ARGUMENT",
                "RESOURCE_EXHAUSTED",
                "FAILED_PRECONDITION",
                "invalid_grant",
                "invalid_client",
                "UNAUTHENTICATED",
            ]
            reason = (
                next((x for x in labels if x.encode() in raw), "other")
                if not download
                else "download"
            )
            raise Failure(f"{reason}:{r.status}")
        return raw if download else json.loads(raw)
    finally:
        c.close()


def access(grant, expected=SCOPE):
    result = request(
        TOKEN,
        "/token",
        data={k: grant[k] for k in ("client_id", "client_secret", "refresh_token")}
        | {"grant_type": "refresh_token"},
    )
    # OAuth may omit scope on refresh when unchanged. The owner setup verifies
    # the exact initial grant before installation.
    check(
        set(result.get("scope", expected).split()) == set(expected.split()),
        "wrong scope",
    )
    return result["access_token"]


def download(url):
    u = urlsplit(url)
    check(
        u.scheme == "https"
        and u.netloc == "storage.googleapis.com"
        and u.path.startswith("/")
        and u.query
        and not u.fragment,
        "unexpected download origin",
    )
    return request(u.hostname, u.path + "?" + u.query, download=True)
