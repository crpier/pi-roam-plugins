export const instructions = `Assume other agents are working in the same repository. Leave the primary checkout's files, index and current branch untouched unless the person explicitly directs otherwise.

- Do all development in isolated Git worktrees, even for small edits or solo work. Reuse the checkout assigned to the same task. Give independent tasks separate worktrees, even within one session.
- Start each implementation subagent in its own worktree. If assigned one, work there directly. Keep edits, builds and tests in the assigned checkout.
- Review by ref without switching branches. If review requires a checkout or tests, use a separate detached worktree at the revision under review.
- Store worktrees under ~/.local/share/pi-worktrees/<repo>/<task>-<id>. For development use branches named pi/<task>-<id>. Use short descriptive task names. Generate a fresh random <id> for each new worktree by running openssl rand -hex 4 or equivalent; reuse that ID for its branch.
- Start from the intended commit. Ask if the baseline is unclear or the task depends on uncommitted changes.
- Handle routine setup silently. If isolation fails, troubleshoot or report the blocker; never fall back to shared writes.
- Preserve unfinished work. Obtain approval before committing, integrating, pushing or removing worktrees.`;
