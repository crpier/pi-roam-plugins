# Provider SDK

Source shared by standalone plugins, not a plugin to install. Each plugin ships the files it uses so a folder install works without the repository, a package registry or Accounts. Each provider keeps its own Pi Secrets bindings, owner settings RPC, user interface and service-specific operations. Accounts is only a settings hub. This SDK does not authorize another plugin to use an account.

## Development

1. Edit the canonical TypeScript here. Add a target to `scripts/provider-sdk.mjs` when onboarding a plugin. Do not edit the generated copies directly.
2. Run `node scripts/provider-sdk.mjs --write` from the repository root. Review and commit the copies with the source. Align version bumps in each affected plugin manifest and package; keep the MCP client version in its provider aligned too.
3. Run `node scripts/provider-sdk.mjs` to check for drift, then `node --test provider-sdk/*.test.mjs`. The suite uses a synthetic loopback callback and mocked provider responses. Both commands are included in `node scripts/quality.mjs`. Each plugin type-checks its own shipped SDK files.

## Contracts

- `auth.ts`: `Configure` accepts a server-derived owner, grant slot, setup action, value and abort signal. Return a settings message or a secret for the vault (`null` removes it). `apiKey("key")` builds the single-key adapter. Never return the secret to the UI or agent.
- `google-auth.ts`: Google Desktop OAuth with isolated pending consent per instance, a loopback listener, PKCE and exact scope checks at sign-in and refresh. Use distinct fixed ports for production; zero lets tests pick an ephemeral port. Separate grants are not proof that the same Google identity authorized each one.
- `google.ts`: call `googleProvider` once per service with its port, grant slots and explicit read/write tool lists. The current transports are Gmail and Calendar only. Export `configure` for setup. For an authorized request use `run(slot, secret, signal, permitted, work)`. Only the provider selects the slot and maps inputs to tools. `work` receives a constrained call function, not tokens. Each write rechecks `permitted`; if a dispatched write fails, treat `uncertain` as requiring human verification, never automatic retry.
- `access.ts` and `owner.ts`: worker and server owner-only audience checks. The server must also check tool switches, current owner and binding. Keep service-specific checks (e.g. Gmail write permissions) in the plugin. `http.ts` bounds provider requests and rejects redirects.

## Opting into approvals and activity

Gmail is the reference integration. Only plugins that include the `reviewed` group in `scripts/provider-sdk.mjs` ship this code. The SDK shares source, not a running approval service, permission grants, history or vault access.

1. **Contracts.** Use `setupContract(plugin)` for the owner-only settings RPC and `changeRequest(plugin, service)` for the native `confirm-change` request. Register the latter with `serveRequestTypes`. Keep the request and table names stable across upgrades. `review-contract.ts` is safe in all facets; `review.ts` and `review-server.ts` are server-only.
2. **Server.** Construct `reviewFlow({ lifetime, operations, successStatuses, defaultOperation })` once per server facet. Use the lifetime from `review-contract.ts`. Supply literal, non-sensitive operation and success codes, never an address, query or message ID. The input is a JSON object with `op`; `batch`, `resume` and `request` are reserved. Only opt in operations whose entire proposed effect can be reviewed from the input. Pass `flow.run` the authenticated caller scope and trusted callbacks. `authorized` checks the current audience and switches, `lookup` reads the current grant and rule, and `wait` uses `waitForReview`. The plugin must check audience before returning data too. Only `dispatch` opens Pi Secrets. Require its `beforeWrite` callback immediately before the single external mutation. A provider must not retry a write; `uncertain` means verify externally. The JSON result must have a `status` other than the reserved `ask`.
3. **Storage.** Bind `activityTable(plugin)` and `activityMethod` in the plugin's untraced local index. In the owner-keyed transaction use `recent(before, line)` to replace the same call ID and keep the latest 50 entries. `record` must await this write; a failed pre-dispatch write stops the call. Serve `activity` and `preview` only to the authenticated owner. Use `flow.preview(ticket, person)` for the latter. The five-minute preview lives in memory; a restart drops pending proposals. The log does not include arguments or response content; normal tool history can still contain both.
4. **Worker and web.** Pass one proposed change per tool invocation through `requestChange`. It raises the native card for Ask and resumes with just the ticket and request ID. `reviewViews(accountSetup, { titles, fields })` supplies the approval form for `requestForm` and the settings activity list. Map each write operation to an explicit title. The plugin owns its labels, policy, account selection and grant revisions.

`review.test.mjs` exercises the adapter with a synthetic inventory provider. Gmail's native harness test separately covers Pi's request and Inbox APIs with a fake mail provider.

## Google connection diagnostics

`testConnection` refreshes the selected grant and lists tools only, via the owner settings RPC. It never requests mail, events or changes. A successful discovery does not guarantee every operation is permitted. `google-errors.ts` maps bounded HTTP failures (16 KiB maximum) and structured MCP errors to fixed stages and allowlisted reasons, service names and hints. Do not copy upstream messages, identifiers or raw error data. Fixed message patterns may supply a tentative category, never upstream text. Missing reasons are inconclusive. Keep `uncertain` after write dispatch, even with a diagnostic.

## Run origin and scheduled grants

Use `origin(tx, api.conversationId)` at tool invocation, in `api.commit`. Require a nonempty homogeneous run of placed owner inputs or `crpier.scheduler` inputs bearing the scheduler's own first-line owner envelope. The name and quoted sender text are never authority. Unknown inputs, mixed sources, other plugins, agents and ambiguities fail closed. The trusted worker wraps provider arguments in `{source,args}`; these fields are not tool parameters. The server verifies the owner against live session access and rejects scheduled review resumption. Like the Pi Secrets boundary, this assumes trusted plugins and runtime, not arbitrary local code isolation.

`scheduledDecision` is a separate allowlist of exact operations. Default deny, no Ask fallback. Use `scheduled:` IDs in `controls` and `ruleSet`. Configuration is per owner and grant, applies to all of that owner's Scheduler runs in eligible sessions, and resets on disconnect. `scheduled:` in activity distinguishes those operations. Interactive, scheduled and preexisting Gmail settings share a revision so any grant change cancels stale approvals. See `integrations.test.mjs` for a native harness example. The optional `Overview` on a preference component reports only configuration state and on-demand activity metadata to Accounts; it must not expose provider grants, request arguments or secrets.
