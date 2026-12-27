# Delegation spike

Test only. Do not install on a live Pi. The worker exposes `crpier_delegate` directly to all main conversations without a workspace enable switch. In each disposable session, main can create one Lead, which can create one Worker. Each call waits for the child's final text. No external provider is used in the test.

## Reproduce

With matching Pi Roam 1.10.0 SDK dependencies available in this directory, run `tsc --noEmit`, `pi-roam plugin check .` and `npm test`. The SDK test server uses a temporary session, the real agent thing, and a scripted faux model. The built-in subagents worker is omitted, not merely hidden from the prompt. No private imports or SDK patches.

The test verifies two linked child registrations, leaf tool exclusion, separate Worker → Lead and Lead → Main tool results, and retention of the tree and quota after a **settled** worker restart. It does not evaluate model judgment or recovery during a call.

## Cutover considerations

- A replacement can use the public worker API. SessionHarness provides the session agent's spawn permission, submission, and settlement. SessionSettings reflects registration. A Durable session document reserves parent/child edges before registration. The Lead receives only the direct delegation tool; the Worker receives no plugin tools. Do not generalize this to unrestricted child grants.
- Disabling the built-in tools via the Subagents setting is not the same as unloading `pi.subagents`. The switch leaves the built-in UI and pending task handling in place. An independent tool does not automatically respect that switch. Provide its own explicit admin-controlled opt-in before deployment. For full removal, drain existing jobs, inventory persisted tasks and test rollback on a disposable instance first.
- Removing the plugin loses its list, bar, conversation tabs and lifecycle handlers. The 1.10.0 harness still hardcodes main-only report wording and `pi__subagents__tools__send` in `plugins/harness/senders.ts`. Test corrective instructions with real models before rollout.
- This spike permanently consumes two slots per session, including failed reservations. Fixed names can collide. No cancellation propagation, archive handling, orphan cleanup, in-flight restart reconciliation, time or token accounting, or custom UI. Production needs durable reconciliation across the registration boundary, explicit tool ceilings, bounded fan-out and cancellation before parallel delegation.
