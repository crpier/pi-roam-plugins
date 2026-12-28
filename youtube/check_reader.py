"""Run next to the packaged reader in an isolated Nix build, synthetic data only."""
import hashlib
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import time
from contextlib import closing
from pathlib import Path

from collector import CATALOG_SCHEMA, CONTROL, SCHEMA
from likes import CONTEXT
from vault import seal


def digest(data):
    return hashlib.sha256(data).hexdigest().encode()


with tempfile.TemporaryDirectory() as tmp:
    base = Path(tmp)
    os.environ.update(CREDENTIALS_DIRECTORY=tmp, YOUTUBE_EXCLUSIONS='1')
    (base / 'catalog-key').write_bytes(os.urandom(32))
    policy = base / 'ignored-youtube'
    excluded = digest(b'youtube:excluded001') + b'\n'
    policy.write_bytes(digest(excluded) + b'\n' + excluded)
    path = base / 'history.sqlite'
    now = int(time.time())
    control = "INSERT INTO control(id,grant_id,phase,since,through,due) VALUES(1,'fixture','ready',1,?,0)"
    with closing(sqlite3.connect(path)) as db:
        db.executescript(CONTROL + SCHEMA)
        db.execute(control, (now,))
        db.executemany('INSERT INTO events(at_ms,video,title,channel) VALUES(?,?,?,?)', [
            (1000, 'fixture0001', 'old', 'same'), (2000, 'fixture0001', 'new', 'same'),
            (3000, 'excluded001', 'private', None)])
        db.commit()
    snap = {'subscriptions': [{'channel_id': 'UC1'}], 'playlists': [
        {'playlist': 'p', 'basis': 'id', 'items': [{'video': 'excluded001'}, {'video': 'fixture0002'}]}]}
    with closing(sqlite3.connect(base / 'catalog.sqlite')) as db:
        db.executescript(CONTROL + CATALOG_SCHEMA)
        db.execute(control, (now,))
        db.execute("INSERT INTO captures(job,sha,imported) VALUES('fixture','key',1)")
        db.execute("INSERT INTO snapshots VALUES('key',?)", (seal(json.dumps(snap).encode(), 'catalog:key'),))
        db.commit()
    likes = {'reported': 2, 'requested': 2, 'as_of': now, 'omitted': 0, 'rows': {
        'fixture0001': {'details': {'channel_id': 'UC1'}}, 'excluded001': {}}}
    (base / 'likes').mkdir()
    liked = base / 'likes' / 'likes.enc'
    liked.write_bytes(seal(json.dumps(likes).encode(), CONTEXT))

    def read(**args):
        payload = json.dumps({'view': 'index', **args}) + '\n'
        return json.loads(subprocess.check_output([sys.executable, '-E', '-s', '-B',
                          Path(__file__).with_name('reader.py'), path], input=payload, text=True))

    before = {f: digest(f.read_bytes()) for f in base.rglob('*') if f.is_file()}
    summary = read(summary=True)
    assert summary['total'] == 2 and not summary['rows'] and summary['counts']['activity_liked'] == 1
    page = read()
    assert [r['video'] for r in page['rows']] == ['fixture0001', 'fixture0002']
    assert page['rows'][0]['events'] == 2 and page['rows'][0]['activity_label'] == 'new'
    assert page['rows'][0]['subscribed'] is True and page['rows'][1]['saved'] is True
    assert before == {f: digest(f.read_bytes()) for f in base.rglob('*') if f.is_file()}
    policy.write_bytes(b'corrupt')
    assert 'error' in read()
    policy.write_bytes(digest(excluded) + b'\n' + excluded)
    likes['as_of'] = now - 7 * 86400
    liked.write_bytes(seal(json.dumps(likes).encode(), CONTEXT))
    assert 'error' in read()
    print('Video index: encrypted fixtures, exclusions, read-only files, expiry and grouping passed')
