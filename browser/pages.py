"""Small, fixed browsing vocabulary for the owner's approved origins."""

import json
from pathlib import Path
import re
import subprocess as sp
import time
from urllib.parse import parse_qsl, quote, unquote, urlencode, urljoin, urlsplit

SITES = {
    "x": "https://x.com",
    "youtube": "https://www.youtube.com",
    "emag": "https://www.emag.ro",
    "epantofi": "https://epantofi.ro",
    "freshful": "https://www.freshful.ro",
}
SHOPS = {"emag", "epantofi", "freshful"}
SEARCH = {
    "x": "/search?q=",
    "youtube": "/results?search_query=",
    "emag": "/search/",
    "epantofi": "/search?q=",
    "freshful": "/search?query=",
}
CART_PATHS = {
    "/cart",
    "/cos",
    "/cosul-meu",
    "/cos-de-cumparaturi",
    "/koszyk",
    "/shopping-cart",
}
PRODUCT = {
    "emag": r"/[^/]+/pd/[a-zA-Z0-9]+",
    "epantofi": r"/p/[^/]+",
    "freshful": r"/p/[^/]+|/produs/[^/]+",
}


def origins(site):
    base = SITES[site]
    if site == "x":
        return [base]
    host = base.removeprefix("https://").removeprefix("www.")
    return ["https://" + host, "https://www." + host]


def identify(url):
    if (
        not isinstance(url, str)
        or len(url) > 1800
        or re.search(r"[\s\\\x00-\x1f]", url)
    ):
        raise ValueError()
    u = urlsplit(url)
    for key in SITES:
        if u.scheme + "://" + u.netloc in origins(key):
            return key
    raise ValueError()


def clean(url, site, *, link=False):
    if identify(url) != site:
        raise ValueError()
    u = urlsplit(url)
    path = unquote(u.path or "/", errors="strict")
    if re.search(r"[\\%?#;\x00-\x1f]|//|(?:^|/)\.{1,2}(?:/|$)", path) or re.search(
        r"%2f", u.path, re.I
    ):
        raise ValueError()
    p = path.rstrip("/") or "/"
    fields = set()
    if site == "x":
        if p == "/search":
            fields = {"q", "f"}
        elif p not in ("/", "/home", "/explore", "/i/bookmarks", "/notifications") and (
            not re.fullmatch(
                r"/[A-Za-z0-9_]{1,15}(?:/status/[0-9]{1,24}|/media|/with_replies)?", p
            )
            or p.lower()
            in (
                "/logout",
                "/login",
                "/settings",
                "/messages",
                "/compose",
                "/i",
                "/intent",
                "/account",
                "/oauth",
                "/signup",
            )
        ):
            raise ValueError()
    elif site == "youtube":
        if p == "/results":
            fields = {"search_query"}
        elif p == "/watch":
            fields = {"v", "list", "t", "index"}
        elif p == "/playlist":
            fields = {"list"}
        elif not (
            p == "/"
            or re.fullmatch(
                r"/(?:feed/(?:subscriptions|history|playlists|you|trending)|shorts/[\w-]+|(?:@[\w.-]+|(?:channel|c|user)/[\w.-]+)(?:/(?:videos|shorts|playlists|streams|posts))?)",
                p,
            )
        ):
            raise ValueError()
    else:
        if p in CART_PATHS:
            pass
        elif (
            p == "/"
            or re.fullmatch(PRODUCT[site], p)
            or re.fullmatch(
                r"/(?:search|c|categorie|category|brand|brands|produse|promotii|oferte|catalog|s)(?:/[\w. +,-]+)*",
                p,
            )
            or (site == "emag" and re.fullmatch(r"/[\w-]+/c", p))
        ):
            if re.search(
                r"/(?:checkout|payment|order|buy|delete|add|remove|login|logout)(?:/|$)",
                p,
                re.I,
            ):
                raise ValueError()
            fields = {"q", "query", "page", "sort", "search", "p", "searchTerm"}
        else:
            raise ValueError()
    query = {}
    for k, v in parse_qsl(u.query, keep_blank_values=True, max_num_fields=40):
        if k not in fields:
            if link or k.startswith("utm_") or k in ("ref", "si", "s", "t", "feature"):
                continue
            raise ValueError()
        if k in query or len(v) > 220 or re.search(r"[:/\\&=\x00-\x1f]", v):
            raise ValueError()
        query[k] = v
    return (
        u.scheme
        + "://"
        + u.netloc
        + quote(path, safe="/@+,-")
        + ("?" + urlencode(query) if query else "")
    )


def same_page(current, url, site):
    # Only www aliases, trailing slash and recognized tracking differences.
    a = urlsplit(clean(current, site))
    b = urlsplit(url)
    return (a.path.rstrip("/"), a.query) == (b.path.rstrip("/"), b.query)


def request(data):
    if not isinstance(data, dict) or not all(isinstance(v, str) for v in data.values()):
        raise ValueError()
    if not data:
        return dict(site="x", url=SITES["x"] + "/home")
    if set(data) in ({"site"}, {"site", "query"}):
        site = data["site"]
        query = data.get("query", "").strip()
        if site not in SITES or len(query) > 150:
            raise ValueError()
        url = SITES[site] + (
            SEARCH[site] + quote(query, safe="")
            if query
            else "/home"
            if site == "x"
            else "/"
        )
    elif "url" in data:
        url = data["url"]
        site = identify(url)
        if set(data) != {"url"}:
            if set(data) != {"url", "action", "product"} or site not in SHOPS:
                raise ValueError()
            path = urlsplit(url).path.rstrip("/")
            if data["action"] == "add":
                if not re.fullmatch(PRODUCT[site], path):
                    raise ValueError()
            elif (
                data["action"] not in ("increase", "decrease", "remove")
                or path not in CART_PATHS
            ):
                raise ValueError()
            if not 3 <= len(data["product"].strip()) <= 240:
                raise ValueError()
    else:
        raise ValueError()
    return dict(
        site=site,
        url=clean(url, site),
        **{k: data[k] for k in ("action", "product") if k in data},
    )


def extract(raw, url, site):
    # No form values, browser refs, page-supplied commands, or arbitrary link targets.
    lines = []
    links = {}
    label = ""
    for line in raw.splitlines():
        text = line.strip().removeprefix("- ")
        if text.startswith("/url: "):
            try:
                target = clean(urljoin(url, text[6:]), site, link=True)
            except ValueError:
                continue
            links.setdefault(target, label)
            label = ""
            continue
        if re.match(
            r"(?:textbox|searchbox|combobox|spinbutton|password|iframe|button|checkbox|radio|slider|switch|navigation|dialog|form)\b",
            text,
        ):
            continue
        text = (
            re.sub(r" \[(?:ref=\w+|cursor=pointer|level=\d+)\]", "", text)
            .strip()
            .rstrip(":")
        )
        label = ""
        if (
            not text
            or re.fullmatch("[a-z]+", text)
            or re.search(r"https?://|\b(?:password|parolă|one-time code)\b", text, re.I)
        ):
            continue
        if text.startswith("link "):
            label = text[5:].strip('"')[:120]
        lines.append(text[:500])
    return lines, links


def browse_page(plan, cli, tab, check_url):
    site = plan["site"]
    url = plan["url"]
    seen = {}
    links = {}
    stale = 0
    limit = time.monotonic() + 18
    for step in range(7):
        if issue := check_url():
            return dict(status=issue)
        try:
            if step:
                cli("scroll", "--tab", tab, "--deltaY", "690", timeout=8)
                time.sleep(0.8)
                if issue := check_url():
                    return dict(status=issue)
            raw = cli(
                "snapshot",
                "--mode",
                "aria",
                "--tab",
                tab,
                "--within",
                "main",
                timeout=10,
            )
            if issue := check_url():
                return dict(status=issue)
        except sp.TimeoutExpired:
            if not seen:
                raise
            reason = "timeout"
            break
        if re.search(
            r"captcha|verify you are human|confirm you.re not a bot|access denied|verifică dacă ești om",
            raw,
            re.I,
        ):
            return dict(status="access_check")
        lines, new_links = extract(raw, url, site)
        before = len(seen) + len(links)
        for line in lines:
            seen.setdefault(line, None)
        for target, label in new_links.items():
            links.setdefault(target, label)
        stale = stale + 1 if len(seen) + len(links) == before else 0
        if stale >= 2 or sum(map(len, seen)) >= 9500 or time.monotonic() > limit:
            reason = "bounded" if stale < 2 else "no_new_items"
            break
    else:
        reason = "scroll_limit"
    if not seen and not links:
        return dict(status="no_readable_content")
    result = dict(
        status="ready",
        url=url,
        text="\n".join(seen)[:9500],
        links=[],
        coverage=dict(scrolls=step, stop=reason),
        fetchedAt=int(time.time()),
    )
    for target, label in links.items():
        if len(result["links"]) >= 45:
            break
        row = dict(url=target, label=label)
        result["links"].append(row)
        if len(json.dumps(result, ensure_ascii=False).encode("utf-16-le")) > 56000:
            result["links"].pop()
            break
    return result


def cart(plan, cli, tab, check_url):
    if issue := check_url():
        return dict(status=issue)
    # Constant, isolated script. Owner-supplied strings are data, never code.
    args = dict(
        tab=tab, expression=Path(__file__).with_name("cart.js").read_text(), arg=plan
    )
    try:
        code = json.loads(cli("eval", "--json", json.dumps(args), timeout=10))
        if isinstance(code, dict):
            code = code.get("value")
        if code not in ("attempted", "unavailable", "ambiguous", "blocked"):
            return dict(status="uncertain")
        return dict(status=code)
    except Exception:
        return dict(status="uncertain")
