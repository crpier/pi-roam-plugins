"""Authenticated encryption for the optional catalog; no credentials in SQLite."""

import hashlib
import json
import os
from pathlib import Path

from cryptography.hazmat.primitives.ciphers.aead import AESGCM


def seal(data, context):
    nonce = os.urandom(12)
    return nonce + cipher().encrypt(nonce, data, context.encode())


def unseal(blob, context):
    return cipher().decrypt(blob[:12], blob[12:], context.encode())


def cipher():
    return AESGCM(
        (Path(os.environ["CREDENTIALS_DIRECTORY"]) / "catalog-key").read_bytes()
    )


def digest(data):
    return hashlib.sha256(data).hexdigest()


def read_snapshot(db, sha):
    blob = db.execute("SELECT body FROM snapshots WHERE sha=?", (sha,)).fetchone()[0]
    return json.loads(unseal(blob, "catalog:" + sha))
