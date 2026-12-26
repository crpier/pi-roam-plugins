"""Owner-operated desktop setup. Never send grants to a Pi tool or log."""

import argparse
import base64
import hashlib
import html
import json
import secrets
import subprocess
import sys
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlsplit

from portability import SCOPE, TOKEN, access, check, request


def consent(client, notice):
    state = secrets.token_urlsafe(32)
    verifier = secrets.token_urlsafe(64)
    challenge = (
        base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest())
        .decode()
        .rstrip("=")
    )
    code = None
    started = False
    days = None

    class Callback(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def reply(self, status, msg, location=None):
            self.send_response(status)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            # Preserve the local form Origin in Chromium, but send no referrer to Google.
            self.send_header("Referrer-Policy", "same-origin")
            self.send_header(
                "Content-Security-Policy",
                "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://accounts.google.com",
            )
            if location:
                self.send_header("Location", location)
            self.end_headers()
            self.wfile.write(msg.encode())

        def do_GET(self):
            nonlocal code
            if self.headers.get("Host") != host:
                return self.reply(403, "Denied")
            u = urlsplit(self.path)
            if self.path == "/":
                return self.reply(
                    200,
                    f"""<title>YouTube · Local activity history</title><h2>Connect YouTube activity</h2>
            <p>{html.escape(notice)}</p>
            <p>Choose the account that owns this project and <b>180 days</b> (or 30 days). If Google requests other services, cancel.</p>
            <p>Authorize automatic daily YouTube activity exports to your private server. A dedicated service keeps a refresh grant. Google may include searches or other actions in the export. Only video activity (time, video ID, activity title and channel) and coverage metadata are stored locally, including changes. No playback duration. Data stays until removed, even after consent expires.</p>
            <p>On request, results can reach your configured AI provider and Pi conversation history. No automatic AI queries or transcript downloads. Disable collection separately from the Pi switch. See the operator guide for disconnection and removal.</p>
            <p>Use of information received from the Data Portability API adheres to the Data Portability API user data and developer policy, including Limited Use requirements.</p>
            <form method=post action=/begin><label>Initial import from <select name=days><option>7</option><option>90</option><option>365</option></select> days ago</label><p><button>Approve local storage and continue to Google</button></p></form>""",
                )
            if u.path != "/callback" or not started:
                return self.reply(404, "Not found")
            q = parse_qs(u.query)
            if q.get("state") != [state]:
                return self.reply(403, "Invalid state")
            code = q.get("code", [""])[0] if not q.get("error") else ""
            self.reply(
                200,
                "Consent returned. Close this tab and check setup status."
                if code
                else "Consent cancelled. Close this tab.",
            )

        def do_POST(self):
            nonlocal started, days
            if (
                self.path != "/begin"
                or started
                or self.headers.get("Host") != host
                or self.headers.get("Origin") != "http://" + host
            ):
                return self.reply(403, "Denied")
            if self.headers.get("Content-Length") not in ("6", "7", "8"):
                return self.reply(400, "Invalid range")
            value = self.rfile.read(int(self.headers["Content-Length"]))
            if value not in (b"days=7", b"days=90", b"days=365"):
                return self.reply(400, "Invalid range")
            days = int(value[5:])
            started = True
            self.reply(303, "", url)

    class Local(HTTPServer):
        def get_request(self):
            sock, addr = super().get_request()
            sock.settimeout(4)
            return sock, addr

        def handle_error(self, *args):
            pass

    with Local(("127.0.0.1", 0), Callback) as srv:
        host = "127.0.0.1:" + str(srv.server_port)
        redirect = "http://" + host + "/callback"
        url = "https://accounts.google.com/o/oauth2/v2/auth?" + urlencode(
            {
                "client_id": client["client_id"],
                "redirect_uri": redirect,
                "response_type": "code",
                "scope": SCOPE,
                "access_type": "offline",
                "include_granted_scopes": "false",
                "prompt": "consent",
                "state": state,
                "code_challenge": challenge,
                "code_challenge_method": "S256",
            }
        )
        print("Waiting for private consent.", flush=True)
        srv.timeout = 2
        deadline = time.monotonic() + 900
        subprocess.Popen(
            ["xdg-open", "http://" + host + "/"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        while code is None and time.monotonic() < deadline:
            srv.handle_request()
    check(code, "consent cancelled or timed out")
    return days, request(
        TOKEN,
        "/token",
        data=dict(
            client,
            code=code,
            code_verifier=verifier,
            redirect_uri=redirect,
            grant_type="authorization_code",
        ),
    )


def authorize(path, notice, not_before):
    check(path.is_file() and not path.is_symlink(), "need a desktop client file")
    spec = json.loads(path.read_text())["installed"]
    client = {k: spec[k] for k in ("client_id", "client_secret")}
    days, result = consent(client, notice)
    check(
        set(result["scope"].split()) == {SCOPE} and result.get("refresh_token"),
        "incorrect or missing grant",
    )
    grant = {
        **client,
        "refresh_token": result["refresh_token"],
        "since": int(time.time()) - days * 86400,
        "not_before": not_before,
    }
    access(grant)
    return grant


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("client", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    check(not args.destination.exists(), "destination exists")
    grant = authorize(
        args.client, "Save a new grant on this machine for your private collector.", 0
    )
    with args.destination.open("x") as out:
        json.dump(grant, out)
    print("Grant saved privately. Install it as the collector credential.")


if __name__ == "__main__":
    import os

    os.umask(0o077)
    try:
        main()
    except Exception:  # noqa: BLE001
        sys.exit("Authorization or installation failed. No automatic retries.")
