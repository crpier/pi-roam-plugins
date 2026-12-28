# Threads

Local adaptation of [Dan Bachelder's Threads](https://github.com/dbachelder/pi-roam-threads/tree/b804a25), MIT. Installed as `crpier.threads` from this directory on Pi Roam 1.10.0. No changes to the built-in Coding plugin. Disable Threads to restore the stock sidebar.

The sidebar shows pinned sessions, an unlabelled inbox, Working, Snoozed and Settled. Working shows the age of the oldest active run beside the spinner, using the same clock as Inbox. Open a row's context menu to pin, settle, snooze or undo. Drag pins into order. Send a message in an open snoozed session to wake it automatically. Opening it or receiving an ordinary agent reply leaves it snoozed. A settled session stays put when read; a newer message brings it back. New uses the last project. Auto-settle uses a fixed seven-day threshold and checks loaded sessions while the sidebar is open. It waits for request data, skips pinned and snoozed sessions and only settles idle sessions. There is no PR tracking, archive list, tree tab or migration. The footer offers request access when something needs attention.

Press `Ctrl+1` through `Ctrl+9` to open the corresponding session row from top to bottom. Folded groups and non-session rows don’t count. The shortcuts also work with the sidebar collapsed, and can be changed in Pi Roam’s keybindings. A regular browser tab may reserve these keys for tab switching.

This fork is not the upstream npm package. Install from this directory. Disable other sidebar replacements first. Upstream license and attribution are preserved in `LICENSE`.

## Optional page integration

`crpier.threads.group-reader` v1 supplies a read-only React component (see `group-reader.ts`). Consumers such as Voice mount it with a stable `sink` ref. While the actionable request inbox is current, `sink.current(row, Date.now())` classifies the viewer's session selection row with the sidebar's `groupOf`. An absent reader means unknown, not Inbox. Reading does not settle, wake or pin a session.

## Creating threads

Ask the main agent to start a new thread, optionally with a self-contained task. `spawn_thread` uses the current workspace by default, or accepts `global` or a project workspace ID. It creates a new session using the requesting person’s Make permission and the destination’s model and location defaults. It does not copy conversation history, grant roles, or ask for elevation. Only runs with one identifiable person and no other placed input authors qualify. An agent, scheduled job or plugin acting alone cannot start a chain of threads.

Shared siblings receive the brief through Pi’s Agent to agent broker; ask the new agent to send a result back or read its answer with the native tools. Existing network and inbox restrictions still apply. Private sources and moves across workspaces force private creation (requires Admin at the destination); private destination defaults also apply. Threads sends the initial private brief as the plugin after checking Send, not as the person. Private threads work independently; open them to see results. No task means the thread waits for input. If delivery is unconfirmed, check the returned session ID before retrying a message. Do not retry creation.
