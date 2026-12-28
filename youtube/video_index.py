"""One read-only projection of three local snapshots. No cache or network."""

import json
import re
import sqlite3
import time
from contextlib import contextmanager, closing


@contextmanager
def snapshot(path):
    with closing(sqlite3.connect(path.resolve().as_uri() + '?mode=ro', uri=True)) as db:
        db.row_factory = sqlite3.Row
        db.execute('PRAGMA trusted_schema=OFF')
        db.execute('PRAGMA query_only=ON')
        db.execute('PRAGMA temp_store=MEMORY')
        db.execute('BEGIN')
        yield db


def project(path, req, stamp):
    from exclusions import filter_catalog, fingerprints, ignored
    from likes import load
    from vault import read_snapshot

    if not fingerprints():
        raise ValueError('exclusions required')
    with snapshot(path) as history, snapshot(path.with_name('catalog.sqlite')) as catalog:
        state = history.execute('SELECT since,through FROM control').fetchone()
        through = catalog.execute('SELECT through FROM control').fetchone()[0]
        capture = catalog.execute('SELECT sha FROM captures WHERE imported IS NOT NULL '
                                  'ORDER BY rowid DESC LIMIT 1').fetchone()
        likes = load(path.parent / 'likes' / 'likes.enc', int(time.time()))
        if not (state and state['through'] and capture and through and likes):
            return {'error': 'Video index needs all three local snapshots'}
        catalog_data = filter_catalog(read_snapshot(catalog, capture[0]))
        coverage = {
            'activity_from': stamp(state['since']), 'activity_through': stamp(state['through']),
            'catalog_as_of': stamp(through), 'likes_as_of': stamp(likes['as_of']),
            'likes_possibly_capped': likes.get('possibly_capped', likes['reported'] >= 5000),
            'likes_omitted': likes['omitted'],
            'missing_membership_files': sum(p['items'] is None for p in catalog_data['playlists']),
            'stale': any(not 0 <= time.time() - ts <= 93600
                         for ts in (state['through'], through, likes['as_of'])),
        }
        events = history.execute("""
            SELECT latest.video, latest.title, latest.channel, stats.n, stats.first_ms, stats.last_ms
            FROM (SELECT video, count(*) AS n, min(at_ms) AS first_ms, max(at_ms) AS last_ms
                  FROM events GROUP BY video) AS stats
            JOIN events AS latest ON latest.video=stats.video AND latest.at_ms=stats.last_ms
        """)
        activity = (dict(row) for row in events)
        return combine(req, activity, likes['rows'], catalog_data, coverage, ignored, stamp)


def combine(req, events, likes, catalog, coverage, ignored, stamp):
    if req.keys() - {'view', 'video', 'q', 'activity', 'liked', 'saved', 'subscribed',
                     'order', 'offset', 'summary', 'snapshot'}:
        raise ValueError
    offset = req.get('offset', 0)
    q = req.get('q', '')
    order = req.get('order', 'recent')
    exact = req.get('video')
    flags = ('activity', 'liked', 'saved', 'subscribed')
    if (type(offset) is not int or not 0 <= offset <= 10000000 or
            not isinstance(q, str) or len(q) > 160 or order not in ('recent', 'repeat', 'id') or
            ('video' in req and not re.fullmatch(r'[\w-]{11}', exact, re.ASCII)) or
            any(type(req[k]) is not bool for k in (*flags, 'summary') if k in req)):
        raise ValueError
    # Cursor carries only local snapshot times, not any video or grant identifiers.
    version = '|'.join(coverage[k] for k in ('activity_through', 'catalog_as_of', 'likes_as_of'))
    if (offset or 'snapshot' in req) and req.get('snapshot') != version:
        return {'error': 'Snapshot changed or missing. Restart at offset 0.'}
    q = q.casefold()
    history = {e['video']: e for e in events if not ignored(e['video'])}
    channels = {c['channel_id'] for c in catalog['subscriptions']}
    membership = {}
    for p in catalog['playlists']:
        for item in p['items'] or []:
            if not ignored(item['video']):
                membership.setdefault(item['video'], {})[p['playlist']] = p['basis']
    matched = []
    counts = dict.fromkeys((*flags, 'activity_liked', 'activity_saved', 'liked_saved', 'all_three'), 0)
    for vid in history.keys() | likes.keys() | membership.keys():
        if ignored(vid) or (exact is not None and exact != vid):
            continue
        event = history.get(vid, {})
        meta = likes.get(vid, {}).get('details', {})
        cid = meta.get('channel_id')
        active, liked, saved = vid in history, vid in likes, vid in membership
        signals = {'activity': active, 'liked': liked, 'saved': saved,
                   'subscribed': cid in channels if cid else None}
        if any(signals[k] is not req[k] for k in flags if k in req):
            continue
        if q and not any(q in (v or '').casefold() for v in
                         (vid, event.get('title'), event.get('channel'), meta.get('title'),
                          meta.get('channel'), *meta.get('topics', []))):
            continue
        for key in flags:
            counts[key] += signals[key] is True
        counts['activity_liked'] += active and liked
        counts['activity_saved'] += active and saved
        counts['liked_saved'] += liked and saved
        counts['all_three'] += active and liked and saved
        matched.append(vid)
    result = {'coverage': coverage, 'snapshot': version, 'total': len(matched),
              'counts': counts, 'rows': [], 'next': None}
    if req.get('summary'):
        return result
    def sort_key(vid):
        e = history.get(vid, {})
        return (-(e.get('n', 0) if order == 'repeat' else 0),
                -(e.get('last_ms', 0) if order != 'id' else 0), vid)
    matched.sort(key=sort_key)
    for vid in matched[offset:offset+10]:
        e = history.get(vid, {})
        meta = likes.get(vid, {}).get('details', {})
        groups = membership.get(vid, {})
        cid = meta.get('channel_id')
        row = {'video': vid, 'liked': vid in likes, 'saved': bool(groups),
               'playlist_count': len(groups),
               'playlists': [{'id': key, 'basis': groups[key]} for key in list(groups)[:4]],
               'events': e.get('n', 0),
               'first_activity': stamp(e['first_ms']/1000) if e else None,
               'last_activity': stamp(e['last_ms']/1000) if e else None,
               'activity_label': e.get('title'), 'title': meta.get('title'),
               'channel': meta.get('channel') or e.get('channel'),
               'subscribed': cid in channels if cid else None}
        if len(json.dumps([result, row])) > 18000:
            if not result['rows']:
                raise ValueError
            break
        result['rows'].append(row)
    end = offset + len(result['rows'])
    if end < len(matched):
        result['next'] = end
    return result
