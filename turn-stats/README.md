# Turn stats

A quiet transcript line after each agent turn with model output, including in subagent tabs. It records wall time, output tokens, model response rate, estimated model spend, and the local finish time. New summaries persist with the conversation; this does not backfill old turns.

- **Elapsed time:** from the first generation task's start to the last one's finish, including tool calls and waits in that run.
- **Output and cost:** sums the run’s committed assistant responses across tool rounds, including any output from partial responses that Roam records. Model cost includes the provider’s input, output, cache read and cache write charges. Subagents' own runs, compaction requests and name generation aren't part of this line. The session cost footer is unchanged.
- **Rate:** timed responses' output tokens divided by their total request-to-completion time. This includes the wait for first output, but not tools or time between model requests. Responses without timing don't count toward the rate. Pi Roam doesn't currently expose a first-output timestamp to its generation hooks, so no TTFT figure is inferred.

Expand a new summary to see uncached input, cache reads and writes, output, timed model requests, timed top-level tool calls, and a snapshot of the session ledger across agents. The ledger includes tool spend and other recorded usage, so it need not equal the sum of visible turn costs. Time totals include only measured calls and show the measured count; parallel tools can overlap. Old summaries keep their original layout.

The cached percentage is total cache reads divided by all prompt tokens (uncached input + reads + writes), weighted by prompt size across requests. No percentage is shown for an empty prompt. A warning icon means a cache warning was emitted during this turn, not that the hit rate fell below an arbitrary threshold. The expanded penalty sums emitted warnings only; if any lack pricing, the amount is unavailable.

Turn the plugin off in Pi Roam’s Plugins page to stop recording these summaries and hide existing ones.

Test with `npm test` and `tsc -p .`. The integration test uses a mock provider in an isolated Roam server.

## Cache miss warnings

Shows a quiet warning in the conversation where a model response lost a significant amount of reusable prompt cache. It uses committed Pi-normalized usage, issues no requests of its own, and does not change model context. Warnings persist in the transcript. No historical warnings are generated on install or reload.

The estimate compares the smaller of the previous and current prompt sizes (`input + cache read + cache write`), subtracting actual cache reads. A drop must exceed 1,024 tokens. First requests, model changes, reset/compaction boundaries, inherited fork history, unsuccessful responses and models with no cache evidence don't warn. Cache evidence is sought in up to 256 recent entries. The baseline uses generation responses only: Roam's cache-warming calls update aggregate usage but don't persist per-refresh entries with timestamps.

A warning is shown once per miss episode, with a one-minute cooldown per conversation. A non-miss or at least five minutes between requests starts a fresh episode. The estimated extra cost is the measured paid-token rate minus the cache-read rate, shown only when pricing is usable and the result is at least one cent. A lost cache reading is not proof of cache eviction or a bill: changed prompt prefixes and provider behavior can produce it too.

The extra cost estimate is already included in the turn total, not a separate charge. When upgrading, remove the standalone `crpier.cachemiss` plugin first to avoid duplicate warnings. Existing warning entries remain readable.
