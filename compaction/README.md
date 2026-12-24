# Cache-preserving compaction

`pi-roam-compaction` is a standalone Pi Roam worker plugin. For OpenAI Responses and ChatGPT Codex Responses, it tries to summarize using a recent, verified generation prefix and a bounded replacement checkpoint. Roam still chooses when and where to compact and owns the resulting transcript entry.

## Install or roll back

Tested against **Pi Roam 1.10.0**. From the running Pi, use **Add plugin** with this folder as its source, or run:

```sh
pi-roam plugin install "$PWD/compaction"
```

The runtime has no third-party dependencies to install. It uses the running Pi's `/v1` APIs. Use `pi-roam plugin off pi-roam-compaction` to return to native compaction for subsequent attempts. Existing checkpoints are standard Roam entries and continue to work after disabling the plugin. Nothing is migrated or removed from the historical transcript by the plugin.

## What it does

1. **Keep the provider prefix.** [OpenCode v2.6.6's compaction implementation](https://github.com/anomalyco/opencode/blob/bd15a6c20e7fc1af357e209f5627f184e644c40c/packages/core/src/session/compaction.ts) prepares an ordinary request (system, tools, active history), then appends a summary instruction. Roam 1.10.0's native compaction instead serializes the selected history into a new summarization prompt and passes `cacheRetention: "none"`. This plugin follows OpenCode's full-window textual approach, not its encrypted checkpoint API or its precompute-and-hold scheduler.
2. **Verify before sending.** Record only in-memory fingerprints of the last successful generation's Responses payload and its measured prompt size (up to 32 conversations per worker; max seed age five minutes). Build the summary request from the conversation's **current active context** using Roam's authorized model access, reasoning level, stream settings and persisted provider session ID. At pi-ai's payload boundary, require the same serialized input prefix, system messages, tool schema/order, model and cache settings. Preserve the tool definitions but set `tool_choice: "none"`. Codex compaction uses SSE, not the conversation's in-flight WebSocket. The plugin never dispatches a captured payload or runs a tool, and has no access to the provider's raw credential.
3. **Replace, don't append.** Ask for a single Markdown checkpoint with decisions, verified work state, unresolved issues, next actions and exact engineering references. Incorporate prior summaries but prune stale and superseded material; leave recent verbatim details to Roam's kept tail. Target about **2,000–3,400 tokens** for complex work, shorter for simple work, with a **4,000-token provider cap** (including reasoning, or lower if limited by the model). Manual compaction instructions steer what to retain. Reject truncation, tool calls and unusable output rather than install a partial checkpoint.
4. **Defer to Roam.** The plugin supplies only a summary through `beforeCompact`; Roam still handles background vs. blocking scheduling, aborts, retention, stale placement and transcript writes. The plugin falls back on cold/old workers, unsupported models/settings, model or range changes, overflow, insufficient headroom, absent/mismatched wire prefixes, or a failed attempt. No seed is shared across conversations or persisted across worker restarts. On fallback, Roam uses its original prompt, limits, and retry policy. In particular, the plugin's summary budget does **not** apply to native fallback. A provider failure after dispatch can incur a speculative request plus native compaction; an incompatible payload is rejected locally before dispatch.

## Measure it on Astra

The worker writes JSON rows with `event: "pi-roam-compaction"` to stderr (the Roam log when running in the background; see `pi-roam paths`). The records do not contain prompt text, summary text, credential material or raw provider errors.

```sh
log=$(pi-roam paths | awk '$1 == "log" { $1=""; sub(/^ +/, ""); print; exit }')
grep -o '{"event":"pi-roam-compaction".*' "$log" | jq -c \
  '{modelId, trigger, path, detail, promptTokens, cacheReadTokens, cacheWriteTokens,
    uncachedInputTokens, outputTokens, reasoningTokens, durationMs, modelDurationMs, cacheHitRatio}'
```

- `cached-prefix` means verified prefix and summary returned to Roam, **not** a guaranteed provider hit or a guarantee a background result was placed. `native-fallback` reports why and includes provider counts if the speculative request reported them; `cancelled` indicates task cancellation.
- `cacheHitRatio = cacheReadTokens / promptTokens`, where `promptTokens = uncachedInputTokens + cacheReadTokens + cacheWriteTokens`. Use `sum(cacheReadTokens) / sum(promptTokens)` rather than averaging hit percentages. `durationMs` covers the plugin hook; `modelDurationMs` is its model call. No duration or usage from the subsequent native fallback is included.
- Compare enabled/disabled runs using matched Astra model, reasoning level, trigger and context size. For the enabled runs, report both warm success **and** fallback rates. Use provider/Roam request telemetry for the native baseline and to include native fallback spend. For quality, run two or more compactions on the same engineering task and check that unresolved requirements, exact commands and paths, test evidence, and dirty/committed state survive without carrying forward settled history. The tests use mock SSE usage, not live Astra measurements.

## API limits and smallest upstream change

1. **No pinned full request at `beforeCompact`.** The hook exposes only the selected source range and `firstKept`; it does not expose the selected tail, final generation options, or the effective request after all hooks. The plugin reads a coherent active context and checks that the selected entries and `firstKept` still line up. Recent tail and newly committed entries can be present as evidence in the request; it does not change the cut. The generation payload observation happens at this plugin's position in the hook chain: a later provider-payload hook or the provider's server normalization/routing can change what actually gets cached. A worker restart also loses the in-memory seed. The plugin does not override another hook's modifications by replaying an opaque body.
2. **No native accounting or completion hook for plugin attempts.** Returning `{ kind: "summary" }` bypasses the native summarizer's usage commit. The plugin records reported spend with `recordUsage` in a separate harness commit, including reported spend for rejected results. It cannot atomically join placement or see unreported provider usage; a worker crash/store failure can leave usage and placement out of sync. Native attempts have no per-attempt completion event available to this plugin.
3. **Proposed upstream delta in Durable, exposed through the existing Roam worker API:** add an optional, durable `strategy` and bounded `maxTokens`/instruction override to `beforeCompact`. Have native execution build an `append-instruction` strategy from the same pinned `ContextView` and request preparation as generation, preserving system/tools/session and letting the provider disable tool calls without removing schemas. Use the existing retry, usage and placement transaction for either strategy, with native serialized fallback on unsupported or unusable requests. Emit a content-free post-attempt event with strategy, result, usage and duration (including fallback attempts). No new transcript format, session command, or scheduler is needed.

## Development

`npm test` exercises the real Durable compaction task and both pi-ai Responses serializers using fixture transports. `npm run check` runs TypeScript, Biome, and Pi Roam's plugin checker. The checker may print an advisory about dashes in the plugin name (this plugin declares no tools).

If the matching Roam package is not published on npm, use a local Roam release as documented in **Writing a plugin in its own repository**. For a local-only check on a machine that already has the matching installed Roam package, you can also link that package under this project's `node_modules/@earendil-works/pi-roam` and supply TypeScript, Biome, and `@types/node` from your local tooling. No installation-specific paths are required at runtime.
