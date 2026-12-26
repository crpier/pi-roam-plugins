# Threads

Local adaptation of [Dan Bachelder's Threads](https://github.com/dbachelder/pi-roam-threads/tree/b804a25), MIT. Installed as `crpier.threads` from this directory on Pi Roam 1.10.0. No changes to the built-in Coding plugin. Disable Threads to restore the stock sidebar.

The sidebar shows pinned sessions, an unlabelled inbox, Working, Snoozed and Settled. Open a row's context menu to pin, settle, snooze or undo. Drag pins into order. Send a message in an open snoozed session to wake it automatically. Opening it or receiving an ordinary agent reply leaves it snoozed. A settled session stays put when read; a newer message brings it back. New uses the last project. Auto-settle uses a fixed seven-day threshold and checks loaded sessions while the sidebar is open. It waits for request data, skips pinned and snoozed sessions and only settles idle sessions. There is no PR tracking, archive list, tree tab or migration. The footer offers request access when something needs attention.

Press `Ctrl+1` through `Ctrl+9` to open the corresponding session row from top to bottom. Folded groups and non-session rows don’t count. The shortcuts also work with the sidebar collapsed, and can be changed in Pi Roam’s keybindings. A regular browser tab may reserve these keys for tab switching.

This fork is not the upstream npm package. Install from this directory. Disable other sidebar replacements first. Upstream license and attribution are preserved in `LICENSE`.

## Optional page integration

`crpier.threads.group-reader` v1 supplies a read-only React component (see `group-reader.ts`). Consumers such as Voice mount it with a stable `sink` ref. While the actionable request inbox is current, `sink.current(row, Date.now())` classifies the viewer's session selection row with the sidebar's `groupOf`. An absent reader means unknown, not Inbox. Reading does not settle, wake or pin a session.
