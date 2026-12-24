# Changelog

## [0.1.0]

- Continue active goals until completion, a blocker, or manual stop, without a follow-up limit.

- Add a session goal pane with bounded durable follow-ups and pause/resume controls.
- Let the main agent activate a goal with `set_goal` when explicitly requested in chat.
- Start from chat with `/goal <objective>` and inferred done checks. Read status with `/goal` or `/goal status`. Keep Pause/Resume in Goal details and leave the composer free of persistent controls.
- Remove the Goal details pane and pause/resume. Stop and clear with `/goal clear` or `/goal stop`.
