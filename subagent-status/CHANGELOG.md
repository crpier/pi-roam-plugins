# Subagent status

## [0.1.1]

- Derive recovered timestamps from one `useHeldEach` call to avoid nested React updates in the subagent bar.
- Render counts directly rather than copying them into state for a settling delay.

## [0.1.0]

- Recover the timestamp of a completed child in the bar and popover after a worker restart, without modifying activity metadata or Turn Stats.
