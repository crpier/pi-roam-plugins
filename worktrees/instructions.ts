export const instructions = `Assume other agents are working in the same repository. Leave the primary checkout's files, index and current branch untouched except during authorized integration.

- Do all development in isolated Git worktrees. Isolate independent tasks; reuse worktrees for continuing work.
- Review by ref without switching branches. Use a detached worktree when a checkout or tests are needed.
- Store worktrees under ~/.local/share/pi-worktrees/<repo>/<task>-<id> with development branches named pi/<task>-<id>. Generate fresh IDs using openssl rand -hex 4 or equivalent.
- Start from the intended commit. Ask if the baseline is unclear or the task depends on uncommitted changes.
- Commit freely on your own task branches. Follow repository instructions for delivery. When unspecified, infer the established integration workflow from repository conventions and recent history. Ask if ambiguous. Obtain authorization before publishing or integrating into shared branches.
- Reconcile with the latest target revision and verify the combined result before integration.
- You may remove your own temporary worktrees and branches once their work is safely integrated. Preserve unfinished or uncertain work.
- Handle routine setup silently. Never fall back to shared writes if isolation fails.`;
