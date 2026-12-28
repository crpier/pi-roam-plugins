# Provider SDK

Source shared by standalone plugins, not a plugin to install. Each plugin ships the files it uses so a folder install works without the repository, a package registry or Accounts. Each provider keeps its own Pi Secrets bindings, owner settings RPC, user interface and service-specific operations. Accounts is only a settings hub. This SDK does not authorize another plugin to use an account.

## Development

1. Edit the canonical TypeScript here. Add a target to `scripts/provider-sdk.mjs` when onboarding a plugin. Do not edit the generated copies directly.
2. Run `node scripts/provider-sdk.mjs --write` from the repository root. Review and commit the copies with the source. Align version bumps in each affected plugin manifest and package; keep the MCP client version in its provider aligned too.
3. Run `node scripts/provider-sdk.mjs` to check for drift, then `node --test provider-sdk/provider.test.mjs`. The suite uses a synthetic loopback callback and mocked provider responses. Both commands are included in `node scripts/quality.mjs`. Each plugin type-checks its own shipped SDK files.

## Contracts

- `auth.ts`: `Configure` accepts a server-derived owner, grant slot, setup action, value and abort signal. Return a settings message or a secret for the vault (`null` removes it). `apiKey("key")` builds the single-key adapter. Never return the secret to the UI or agent.
- `google-auth.ts`: Google Desktop OAuth with isolated pending consent per instance, a loopback listener, PKCE and exact scope checks at sign-in and refresh. Use distinct fixed ports for production; zero lets tests pick an ephemeral port. Separate grants are not proof that the same Google identity authorized each one.
- `google.ts`: call `googleProvider` once per service with its port, grant slots and explicit read/write tool lists. The current transports are Gmail and Calendar only. Export `configure` for setup. For an authorized request use `run(slot, secret, signal, permitted, work)`. Only the provider selects the slot and maps inputs to tools. `work` receives a constrained call function, not tokens. Each write rechecks `permitted`; if a dispatched write fails, treat `uncertain` as requiring human verification, never automatic retry.
- `access.ts` and `owner.ts`: worker and server owner-only audience checks. The server must also check tool switches, current owner and binding. Keep service-specific checks (e.g. Gmail write permissions) in the plugin. `http.ts` bounds provider requests and rejects redirects.
