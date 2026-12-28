# YouTube

Install the separately pinned collector and reader (`bc09c4d8:youtube`) first. On explicit request in an owner-only session, `raccoon__youtube__tools__read` supports status, history (optional `q`), channels and exports. For private playlist and subscription snapshots use `catalog` (separate sync status), `playlists`, `items` (pass `playlist`) and `subscriptions`. The optional YouTube Data API feed adds `likes_status`, `likes` (optional `q`) and `video` (supply a liked video ID as `video`). Membership never establishes viewing. `raccoon__youtube__tools__timeline` accepts the same offset-qualified ISO intervals as Health Connect and Jellyfin. These are point events, not playback spans. No external API or transcript calls from queries. Tool results can enter the selected model and saved conversations. Disabling analysis does not stop collection or restrict trusted Pi shell code. Sharing later can expose previous answers.

On an installation with local exclusions, liked-video counts and results are filtered, not a mirror of your account. `possibly_capped` still describes the upstream playlist. Exclusions do not modify YouTube.

## Preferences → YouTube (also available from Accounts)

This plugin is packaged separately from the original Python collectors and reader. Keep the existing systemd credential isolation and mandatory exclusions; never copy grants to Pi. The server queries only the local reader socket. Each feed has independent import coverage, not a Google sign-in test. No import yet does not prove a grant is absent. Status polling here does not create exports, refresh access or send data to external tools.

The owner can turn off direct agent reads per feed. This restricts the existing session-level Analyze permission, never expands it. Scheduled runs and non-person inputs are blocked. Disabling reads does not halt collectors, revoke Google consent, erase data or limit trusted code on the machine. The optional Accounts hub shows up to 50 read operations with time, permission and outcome only. Never infer viewing from membership or send private history to transcript services.
