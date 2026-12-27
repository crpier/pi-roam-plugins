# Recursive delegation

Opt-in pilot for Pi Roam 1.10.0. Sessions use the built-in Subagents conversations, list and controls. The replacement tools maintain a separate durable job tree. No changes to the harness or Turn Stats. [Subagent status](../subagent-status/) is an optional UI workaround, not a runtime dependency.

## Enable for one session first

Install `delegation` from a permanent checkout per the [repository guide](../README.md). Keep `pi.subagents` loaded. Wait for native jobs to settle, then override Subagents in the test session and turn its operational tools off. As an administrator, override Recursive delegation there, choose maximum depth (1–8, default 2, main is zero) and enable. The nearest policy applies. No opt-in means no delegation tools. If native operations are still on, new delegation requests are refused.

- `crpier_delegate({task, name?, profile?, wait?, tools?, maxDepth?})`: create a fresh child with a self-contained assignment. By default an asynchronous job sends its answer to its immediate parent. `wait:true` returns that answer instead. Use unique names. A lead can delegate; workers and reviewers cannot. With defaults, Main → Lead → Worker. Profiles inherit the session model; they are not independent security sandboxes. Lead and worker can use read, edit, write and shell commands when offered; reviewer gets only read. Explicit tool lists and depth options only narrow capabilities.
- `crpier_delegate_list({})`: inspect your subtree and outcome summaries. These refer to delegated jobs, not later manual messages in their conversations.
- `crpier_delegate_stop({name})`: request cancellation of a descendant and its subtree. Native archive/restore still operates on individual conversations.

Limits: four active direct children per parent, eight active jobs and 128 total job records per session. A new session starts fresh. The native UI is flat. The stock sender prompt still mentions native messaging; children are instructed to return results instead. No token budget or custom model picker. Test restart recovery and cancellation under your workload before broad use.

To roll back, finish or stop jobs first, disable the policy and restore native Subagents tools. Disabling the policy alone does not cancel jobs. Keep the plugin loaded until work settles. Run `npm run check` and `npm test` with the matching SDK; the hybrid test uses sibling Turn Stats and Subagent Status sources and disposable data.
