# Scheduler

Ask Pi to schedule a prompt: “In three days remind me here to check adoption”, “Every Friday at 4pm in Europe/London review the metrics in a fresh session”, or “Pause the Friday report”. No UI or slash commands. The five main-agent tools are `schedule_message`, `list_scheduled_messages`, `update_scheduled_message`, `cancel_scheduled_message`, and `scheduled_message_history`. Ask to list or change your schedules from any session. Like any tool output, details are visible in the conversation where you request them.

## Timing and delivery

- One-shot timestamps include an offset or Z. Intervals are in seconds (minimum 60) from creation, not the last delivery. Cron uses five fields, ranges, lists, steps and English three-letter month/day names. Explicit IANA zones stick with the schedule. Nonexistent wall times skip; a repeated wall minute fires twice. The default comes from the last visible browser to report a zone for that person, or the server before then.
- The server stores schedules, not the browser. Closing the tab is fine. Overdue occurrences coalesce into one delivery at the next opportunity. The original cadence stays intact. A paused recurring schedule skips paused slots on resume; a past one-shot runs on resume. `end_at` bounds scheduled times, `max_runs` counts accepted prompts.
- Target the current conversation's main agent, another session by ID, or a fresh session per occurrence in the original workspace. New sessions need self-contained prompts. Archived session targets are restored if permitted. New activity resurfaces settled sessions in Threads. A busy agent receives a follow-up, not a steering message. A queued occurrence suppresses additional submissions for that schedule until it starts. Fresh sessions wait for the previous run to finish.
- The plugin sends as Scheduler. It checks access for the creator. A scheduled run may use the scheduler tools; normal model usage and approvals apply. Cancellation cannot recall accepted prompts. History records delivery, not whether the agent accomplished its task. Transient errors back off and retry with the same request ID. Permanent destination failures disable the schedule; correct the target and resume. History retains up to 100 events per schedule, newest first.

## Background compaction

After a successful main-agent answer above 80,000 context tokens (including cached tokens), Scheduler checks for an active future prompt targeting that session. It stores one deadline per session, reset by each qualifying answer. After 30 minutes it skips archived sessions and checks that the next active delivery is more than five minutes away. If the answer is still current and the conversation is idle and not already compacting, it starts Pi’s normal `/compact` in the background. This can incur model usage. It does not change delivery times or guarantee cache savings. Paused and fresh-session schedules do not trigger it. The check runs on answers, not retroactively when another session creates a schedule.

## Development

Use Pi Roam 1.10.0 and its matching SDK. `npm run check` checks TypeScript and the plugin manifest. `npm test` includes isolated Roam test servers and fake models. Install from this directory with `pi-roam plugin install "$PWD" --yes`.
