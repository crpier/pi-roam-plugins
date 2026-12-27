# Subagent status

A temporary UI workaround for [Pi Roam #13607](https://github.com/earendil-works/pi/issues/13607), tested against **Pi Roam 1.10.0**. After a worker restart, a finished subagent can look like it is still running. The activity reporter can see only the latest entry on attachment; a display-only entry such as a Turn Stats summary carries no model timestamp. An idle row with no timestamp looks the same as a child just starting.

## Install and roll back

Install `subagent-status` from a permanent checkout as described in the [repository guide](../README.md). Keep built-in Subagents loaded. No changes to Turn Stats or Inline Widgets are needed. Do not combine with another `SubagentsBar` replacement. To roll back, disable `crpier.agentstatus` in plugin settings. The stock bar returns; no data migration or cleanup is needed.

## What changes

The summary chip and its popover use the registered session agent and Roam’s normal conversation opener, search, archive and restore controls. The plugin checks only visible, unarchived, idle rows with no last-activity time. A confirmed answer supplies its timestamp for grouping, sorting and counts in these two views. **Archive all** includes recovered done rows, using the same Archive permission and native calls as other completed rows. Recovery itself never writes a row, adds an entry, starts a run or calls a model.

The worker checks the reader’s session access with `admitBySessionAccess` and verifies that the conversation is a registered, unarchived child, not the main conversation. It follows the eight most recent entries and run state together, inside the worker. Only a timestamp or zero crosses the new remote. No transcript text is returned, logged or stored by the plugin. A new run, failure or archive invalidates the recovered time. Native activity and run states always take precedence.

## Limits and verification

- This does **not** repair server metadata, change activity in other views or affect the agent tools. A probe per ambiguous row can wake the session worker and keep it awake while the bar is mounted.
- If access is unavailable, the answer is older than the eight-entry window, or the latest evidence is inherited, a reset, new input, tool call or non-normal finish, the native status stands. A newly created child can still show as running. The bar updates immediately, so rapid follow-ups may briefly show as done between runs.
- The bar, list, CSS, messages, elapsed clock, grouping and page fixtures adapt Earendil’s MIT-licensed Pi Roam 1.10.0 (`apps/roam/plugins/subagents` and `apps/roam/test` at `dadd95045c6902b9c05c4f19a0e35bd7c788c553`); see [LICENSE.upstream](LICENSE.upstream). English strings. Review these copies after upgrades and retire the plugin once native reporting is fixed.
- With repository dependencies in place, run `tsc --noEmit`, `pi-roam plugin check .`, `npm test` and `npm run test:page` here. Tests use synthetic data, the sibling Turn Stats plugin, real Roam test workers and SDK DOM stand-ins, not a live browser. After installing, compare the chip and list after a completed worker restarts; confirm a new task returns to Running and the original conversation opens.
