"""One scoped owner request through the official Browse CLI and extension."""

import contextlib
import fcntl
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess as sp
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
import pages

ORIGIN = "https://x.com"
HOME = ORIGIN + "/home"
PROFILE = Path("/var/lib/raccoon-browser/profile")
TAB = "raccoon-home"


def project(snapshot):
    # Use the article's accessible name and its first status link only. Do not
    # return other landmarks, profile controls, tracking URLs or nested posts.
    items = {}
    article = None
    for line in snapshot.splitlines():
        indent = len(line) - len(line.lstrip())
        if article and indent <= article[0]:
            article = None
        if article:
            match = re.fullmatch(
                r"\s*- /url: (?:https://x\.com)?(/[A-Za-z0-9_]{1,15}/status/[0-9]{1,24})(?:\?\S*)?",
                line,
            )
            if match:
                url = ORIGIN + match[1]
                items.setdefault(url, dict(url=url, text=article[1][:900]))
                article = None
                if len(items) >= 24:
                    break
        elif match := re.match(r'^\s*- article "(.+)"(?: \[|:|$)', line):
            label = match[1].strip()
            if label and not label.startswith("Ad "):
                article = (indent, label)
    if items:
        return dict(
            status="ready", items=list(items.values()), fetchedAt=int(time.time())
        )
    return dict(status="no_readable_posts")


def survey(check_url):
    """Accumulate before scrolling: virtual lists drop earlier entries."""
    found = {}
    stale = 0
    deadline = time.monotonic() + 22
    for step in range(13):
        try:
            if issue := check_url():
                return dict(status=issue)
            if step:
                cli("scroll", "--tab", TAB, "--deltaY", "690", timeout=8)
                time.sleep(0.85)
                if issue := check_url():
                    return dict(status=issue)
            snapshot = cli(
                "snapshot",
                "--mode",
                "aria",
                "--tab",
                TAB,
                "--within",
                "main",
                timeout=12,
            )
            if issue := check_url():
                return dict(status=issue)
        except sp.TimeoutExpired as exc:
            if not found:
                raise
            reason = exc.cmd[1] + "_timeout"
            step -= 1
            break
        page = project(snapshot)
        if not found and not page.get("items"):
            return page
        before = len(found)
        for item in page.get("items", []):
            found.setdefault(item["url"].rsplit("/", 1)[1], item)
            if len(found) == 24:
                break
        if not step:
            initial = len(found)
        stale = stale + 1 if len(found) == before else 0
        if len(found) == 24:
            reason = "sample_limit"
            break
        if stale >= 3:
            reason = "no_new_items"
            break
        if time.monotonic() >= deadline:
            reason = "time_limit"
            break
    else:
        reason = "scroll_limit"
    return dict(
        status="ready",
        items=list(found.values()),
        fetchedAt=int(time.time()),
        coverage=dict(initial=initial, unique=len(found), scrolls=step, stop=reason),
    )


def cli(*args, timeout=5):
    return sp.check_output(
        ["browse", *args],
        stdin=sp.DEVNULL,
        stderr=sp.DEVNULL,
        timeout=timeout,
        text=True,
    )


def stop(p):
    if p.poll() is None:
        p.terminate()
        try:
            p.wait(4)
        except sp.TimeoutExpired:
            p.kill()
            p.wait()


def lookup(extension, plan=None):
    if plan is None:
        plan = dict(site="x", url=HOME)
    url = plan["url"]
    site = plan["site"]
    allowed = pages.origins(site) if site != "x" else [ORIGIN]
    root = Path(os.environ["RUNTIME_DIRECTORY"])
    os.chdir(root)
    os.environ.update(
        HOME=str(root),
        XDG_RUNTIME_DIR=str(root),
        XDG_CONFIG_HOME=str(PROFILE.parent / ".config"),
        XDG_CACHE_HOME=str(root / "cache"),
        DISPLAY=":96",
        XAUTHORITY=str(root / "auth"),
        OPENCODE_BROWSER_AUTO_UPDATE="off",
        OPENCODE_BROWSER_AUTOSTART="off",
    )
    if not PROFILE.is_dir():
        return dict(status="sign_in_required")
    with (PROFILE / "control.lock").open("a") as lock, contextlib.ExitStack() as stack:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return dict(status="browser_busy")

        def start(*args, out=sp.DEVNULL):
            p = sp.Popen(args, stdin=sp.DEVNULL, stdout=out, stderr=sp.DEVNULL)
            stack.callback(stop, p)
            return p

        Path("auth").touch()
        sp.run(
            ["xauth"],
            input=f"add :96 . {secrets.token_hex(16)}\n",
            text=True,
            stdout=sp.DEVNULL,
            check=True,
            timeout=3,
        )
        start(
            "Xvnc",
            ":96",
            "-geometry",
            "1100x800",
            "-depth",
            "24",
            "-auth",
            str(root / "auth"),
            "-rfbport",
            "-1",
            "-rfbunixpath",
            str(root / "vnc.sock"),
            "-SecurityTypes",
            "None",
            "-nolisten",
            "tcp",
            "-localhost",
        )
        ext = root / "extension"
        shutil.copytree(extension, ext)
        ext.chmod(0o700)
        relay = start("browse", "serve")
        time.sleep(1)

        def status():
            info = json.loads(cli("status", "--json"))
            if (
                relay.poll() is not None
                or info["relay"]["pid"] != relay.pid
                or info["relay"]["endpoint"] != "http://127.0.0.1:19988"
            ):
                raise RuntimeError()
            return info

        if status()["connected"]:
            raise RuntimeError()
        with open("pair", "w") as f:
            pair = start("browse", "pair", "--wait-seconds", "14", out=f)
        for _ in range(50):
            m = re.search(
                r"^Pairing code: ([A-Za-z0-9]{4}-[A-Za-z0-9]{4})",
                Path("pair").read_text(),
                re.M,
            )
            if m:
                break
            time.sleep(0.1)
        else:
            raise RuntimeError()
        ticket = ext / "relay-pairing.json"
        ticket.write_text(json.dumps(dict(code=m[1], port=19988)))
        start(
            "chromium",
            f"--load-extension={ext}",
            f"--user-data-dir={PROFILE}",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-background-networking",
            "--disable-dev-shm-usage",
            "--disable-sync",
            "--window-size=1100,800",
            "about:blank",
        )
        pair.wait(16)
        ticket.unlink()
        Path("pair").unlink()
        if not status()["connected"]:
            return dict(status="pairing_failed")
        spec = dict(
            action="new", url=url, id=TAB, readOnly=False, allowedOrigins=allowed
        )
        opened = json.loads(cli("tabs", "--json", json.dumps(spec), timeout=15))
        if opened.get("existed") or opened.get("lent") or opened.get("id") != TAB:
            raise RuntimeError()
        try:
            if set(opened.get("allowedOrigins", [])) != set(allowed):
                raise RuntimeError()
            time.sleep(5)

            def check_url():
                tabs = json.loads(cli("tabs", "list"))
                if isinstance(tabs, dict):
                    tabs = tabs["tabs"]
                current = next(t["url"] for t in tabs if t.get("tab") == opened["tab"])
                if current == url:
                    return None
                if any(
                    current.startswith(o + "/i/flow/login")
                    or current.startswith(o + "/login")
                    for o in allowed
                ):
                    return "sign_in_required"
                if "action" not in plan and url != HOME:
                    try:
                        if pages.same_page(current, url, site):
                            return None
                    except ValueError:
                        pass
                return "unexpected_page"

            if "action" in plan:
                outcome = pages.cart(plan, cli, TAB, check_url)
                if outcome["status"] == "attempted":
                    time.sleep(2)
                return outcome
            if url == HOME:
                return survey(check_url)
            return pages.browse_page(plan, cli, TAB, check_url)
        finally:
            # Even if the relay stops responding, ExitStack shuts down this
            # dedicated browser and relay. Do not lose already verified pages.
            with contextlib.suppress(sp.TimeoutExpired, sp.CalledProcessError):
                cli("tabs", "close", "--tab", TAB)
                if TAB in cli("tabs", "list"):
                    raise RuntimeError()


def serve(extension):
    plan = {}
    try:
        try:
            wire = sys.stdin.buffer.readline(10000)
            if not wire.endswith(b"\n"):
                raise ValueError()
            plan = pages.request(json.loads(wire))
        except (ValueError, TypeError):
            return dict(status="invalid_request")
        result = lookup(extension, plan)
        # Bound JS string length even for emoji-heavy labels.
        if len(json.dumps(result, ensure_ascii=False).encode("utf-16-le")) > 58000:
            for item in result.get("items", []):
                item["text"] = item["text"][:490]
        return result
    except sp.TimeoutExpired as exc:
        if "action" in plan:
            return dict(status="uncertain")
        return dict(
            status="timeout", stage=exc.cmd[1] if exc.cmd[0] == "browse" else "startup"
        )
    except Exception:
        return dict(status="uncertain" if "action" in plan else "browser_unavailable")


if __name__ == "__main__":
    print(json.dumps(serve(sys.argv[1]), ensure_ascii=False))
