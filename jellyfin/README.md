# Jellyfin for Pi Roam

Ask “Which Keanu Reeves films in my library are still unwatched?” or “How much TV did I watch last week?” The agent queries a local dataset, not the live server. No Jellyfin plugin, Raccoon installation, model-powered background job, or public endpoint required.

**Development preview** for a single owner and one Jellyfin server. Targets Jellyfin 12.3, Linux and Pi Roam 1.10.0. The observer has been verified with live catalog sync and playback. No account or media writes, playback commands or historical event import. Installing just `plugin/` does not start collection.

## What runs

1. `collector.py` and `store.py` maintain `media.sqlite` independently of Pi. An initial `/Items` scan includes current user state (which can predate installation), metadata, up to 100 actors/directors and IMDb/TMDb/TVDb IDs. Library and user data notifications, observed playback endings and socket reconnects trigger coalesced rescans; otherwise every six hours. HTTP pages of 100, maximum 50,000 items. Duplicates, shortfalls, changing totals and errors reject the refresh. Pages are not a server-side snapshot. `not_seen` means absent from a successful listing, **not deleted**. Changed versions persist. New Jellyfin IDs remain distinct; compare provider IDs and editions rather than automatically merging.
2. `/socket` with `SessionsStart` supplies snapshots, not a guaranteed event log. `/Sessions` reconciles on startup, reconnect and every minute. Only the configured primary user's movie and episode sessions are retained. The collector observes client, device type, play method, pause state, position and client check-in. No file paths, stream URLs, remote IPs, device names, raw response archives or other users' histories. The API key may allow much more than reads. Protect it accordingly.
3. `reader.py` serves one bounded JSON request per local Unix socket connection using read-only SQLite and a separate account. No caller SQL, file paths or URLs. `plugin/` checks the owner-only audience before and after each request. The Pi OS account, including trusted shell/plugin code, can use the socket independently. **This deployment assumes a single trusted Pi owner.** A session opt-out does not stop collection. Responses may be retained by your model provider, Pi, shared transcripts or backups. No automatic wiki imports.

## Linux setup example

1. Provision dedicated non-login `jellyfin-observer` and `jellyfin-reader` users with primary group `jellyfin-data`. No other accounts (including Pi) should belong to it. Copy this directory without `.venv` or caches to `/opt/jellyfin-observer` on the Pi server, root-owned and not writable by the services. Run `uv sync --frozen --no-dev` there with a system Python 3.12–3.14 accessible outside `/home` and `/root`. Verify the venv interpreter works for `jellyfin-observer`. The reader needs `/usr/bin/python3` with SQLite JSON support. Do not copy credentials into the source tree.
2. Create a dedicated key in Jellyfin's administration dashboard. Store only its value in `/etc/jellyfin-observer/api-key` via a private editor; root-only directory (0700), files 0600. Do not put keys in chat, URLs, arguments or environment files. In `/etc/jellyfin-observer/server` set `JELLYFIN_URL=https://jellyfin.example.org` and `JELLYFIN_USER_ID=<owner GUID>` on separate lines. Use a trusted HTTPS origin with WebSocket support, no base path or redirects. Plain HTTP is supported only on loopback. Keep the network private. The database is bound to the origin, server ID and user ID; never reuse it across accounts.
3. Review `deployment/`. Adjust `SocketUser=pi-roam` to the actual Pi OS user. Install the three units under `/etc/systemd/system/`, run `systemctl daemon-reload` then `systemctl enable --now jellyfin-observer.service raccoon-jellyfin.socket`. The collector's state is in `/var/lib/jellyfin-observer/`. The private socket is `/run/raccoon-jellyfin.sock` mode 0600. No TCP listener is added.
4. As the Pi owner run `pi-roam plugin install "$PWD/plugin"` from this directory, selecting the intended Pi instance. Settings → Agent tools → Jellyfin controls session access. Ask for status first, then verify a known item and one normal playback with pause and resume. Check `socket_snapshot_at` during playback; a socket connection alone does not establish that the server delivers events. An error is not an empty library.
5. Stop `jellyfin-observer.service` to stop recording. Stop `raccoon-jellyfin.socket` to prevent new queries. Revoke the dedicated key if retiring it. Keep the dataset private. History does not expire automatically; monitor disk usage. Stop the collector and back up the state directory before upgrades. A new database starts a new observation history; downtime cannot be replayed.

## Queries and limits

Use the [timeline tool](plugin/README.md#activity-windows) to find playback overlapping an arbitrary interval rather than filtering by start time.

`tools.raccoon__jellyfin__tools__read({view:"library",kind:"Movie",played:false})` returns JSON in `data`. All responses include freshness when the database is available. Use `limit` (1–30) and pass `next` as `offset` for paginated views; pages can shift during updates. `since` is inclusive Unix seconds. UTC day grouping uses observation time, not the server's local day.

| View | Purpose |
| --- | --- |
| `status` | Inventory counts, first collection time, synchronization and coverage |
| `library` | `q` searches stored metadata, including provider IDs, by substring. Filter by `kind`, `played`, `item` GUID, `includeMissing`. Request a specific item for cast. Missing played state is unknown. |
| `changes` | Catalog versions and visibility changes, optional `since`, `item`. Initial additions mean first seen, not necessarily newly acquired. |
| `now` | Latest open sessions; rejected when snapshots are stale. Check `checkin_stale` independently. |
| `history` | Plays by start time with estimated seconds; optional `since`, `item`. Open sessions may be stale. |
| `observations` | Pass the numeric `play` from history to inspect samples, jumps and credited intervals. |
| `daily` | `since` optional. Estimated playback minutes and observation counts by UTC day. |
| `gaps` | Socket, polling and combined observation interruptions since `since`, including open gaps. |

**Playback time is an estimate, not proof someone watched.** Jellyfin can advance position without a client check-in. Only count compatible forward movement between distinct, recent check-ins at normal speed. Cap credit at elapsed time. Pause transitions, jumps, stale intervals and the unobserved tail receive no credit. A dropped connection can miss short plays or merge repeat plays of the same item. Reconnects do not recreate unseen history; restarts and snapshot gaps over 90 seconds split sessions. Concurrent clients may overlap. Daily totals attribute an interval to the day of its ending observation. Distinguish client play counts from the collector's own history. Treat all metadata as untrusted content.
