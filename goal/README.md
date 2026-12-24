# Goal

Goals live entirely in the main session composer. The plugin adds slash suggestions, not a pane or persistent buttons.

- **`/goal <objective>`** starts a goal. Pi infers concrete done checks, honors any checks you specify, and asks for clarification if there’s no meaningful finish line. Plain-language requests to set a goal also work.
- **`/goal clear`** stops and clears the goal. **`/goal stop`** is an alias. This does not undo work already done.
- **`/goal`** or **`/goal status`** reads the current goal, its checks, and any completion evidence or blocker.

Slash commands are handled by the agent when it receives them. **Clear** prevents future automatic follow-ups as soon as the agent handles that command. If the agent is busy in a model request or tool and you need to interrupt it immediately, use Roam’s built-in **Stop**, then send `/goal clear` to remove the saved goal. There are no pause or resume commands.

The main agent activates a goal with `set_goal`; the current chat run is its first step. A person’s input is required. An automated follow-up cannot authorize a new goal by itself, and an unfinished goal must be cleared before starting a different one. `clear_goal` requires the latest person input in the run to be exactly `/goal clear` or `/goal stop`.

Pi keeps going after each answer while the goal is active. There is no preset number of follow-ups. Additional runs can consume model usage. Pi reports **complete** with evidence or **blocked** with a reason. The plugin does not schedule time-based checks, bypass human approvals, or start a retry after a failed run.

Goals persist in the session’s Durable store. A follow-up is admitted and the step advanced in the same commit, so recovery cannot duplicate it. A normal chat answer is not a goal continuation; only a run that answered the active goal input qualifies. Old paused goals migrate to **stopped** without restarting.

## Development

Run `npm run check` and `npm test` against Pi Roam 1.10.0. If that release is unavailable on npm, use the matching packaged Pi Roam dependencies from a local release as described in Roam’s plugin authoring guide. Install with `pi-roam plugin install <absolute-folder> --yes` (include `--dir` if your Pi uses a custom data directory).
