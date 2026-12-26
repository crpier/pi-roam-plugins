import { AssistantEntry, CompactionEntry, contribute, defineFacet, ResetEntry, ToolResultEntry } from "@earendil-works/pi-roam/v1";
import { defineDoc, defineExtension, GenerationTask, hook, type EntryId, type TaskId } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { canWarn, detect, sample, type Baseline, type Episode } from "./detection.ts";
import { CacheWarning, type Notice, TurnStatsEntry, turnstats } from "./plugin.ts";
import { matchMisses, sessionTotal, summarize, type Response } from "./stats.ts";

const Notices = defineDoc<Episode>({
	kind: turnstats.id("cache-notices"), version: 1, scope: "conversation", history: "latest", fork: "initial",
	initial: () => ({ key: null, lastNotice: null }), checkpointWhen: () => true,
});

export default defineFacet((host) => {
	contribute(host, turnstats.id("observe"), (self) => {
		const harness = self.registry(SessionHarness);
		self.contribute(HarnessPlugins, [defineExtension({
			name: turnstats.id("hooks"),
			hooks: [hook(GenerationTask, {
				afterResponse: async (message, api, ctx) => {
					const current = sample(message);
					const open = harness.value;
					if (!current || !open || open.closing) return;
					// afterResponse runs before the response's entry is committed. Never compare it to itself.
					let prev: Baseline | undefined;
					let cursor: Parameters<typeof api.entries>[2];
					history: for (let pages = 0; pages < 4; pages++) {
						const batch = await api.entries({ order: "descending" }, 64, cursor, ctx);
						for (const entry of batch.items) {
							// Compaction, reset/handoff and inherited fork history are cold boundaries.
							if (entry.conversationId !== api.conversationId || entry.head !== undefined ||
								entry.kind === ResetEntry.kind || entry.kind === CompactionEntry.kind) break history;
							if (entry.kind !== AssistantEntry.kind) continue;
							const assistant = entry.model?.[0];
							if (assistant?.role !== "assistant") continue;
							const older = sample(assistant);
							if (!older) continue;
							if (older.key !== current.key || older.at > current.at) break history;
							prev ??= older;
							prev.cacheSeen ||= older.cacheSeen;
							if (prev.cacheSeen || current.cacheSeen) break history;
						}
						cursor = batch.next;
						if (!cursor) break;
					}
					let miss = prev && detect(prev, current, message.usage);
					if (prev && miss && message.usage.cacheRead === 0) {
						// Compatible providers can report a generic provider ID in the response.
						const choice = (await api.agent(ctx)).model;
						const model = api.models.getModel(message.provider, message.model)
							?? (choice && api.models.getModel(choice.provider, choice.modelId));
						miss = detect(prev, current, message.usage, model?.cost.cacheRead);
					}
					const prior = await api.snapshot(Notices, api.conversationId, ctx);
					if (!miss && !prior?.key) return;
					const conversation = await open.durable.conversation(api.conversationId, ctx);
					await conversation?.commit(async (tx) => {
						const state = await tx.doc(Notices, api.conversationId);
						if (!miss) {
							state.key = null;
							return;
						}
						const now = api.now();
						const warn = canWarn(state, current.key, miss, now);
						state.key = current.key;
						if (warn) state.lastNotice = now;
						await tx.appendEntry(CacheWarning, api.conversationId, {
							data: { ...miss, quiet: !warn, read: message.usage.cacheRead, at: current.at },
						});
					}, ctx);
				},
				onRunEnd: async (run, api, ctx) => {
					const open = harness.value;
					if (!open || open.closing || run.first === undefined || run.last === undefined) return;
					const task = await open.durable.getTask(run.taskId, ctx);
					const endedAt = task?.endedAt ?? api.now();
					const responses: { id: EntryId; taskId: TaskId | undefined; message: Response & { timestamp: number } }[] = [];
					const tools: { id: EntryId; ms: number | undefined }[] = [];
					const misses: { id: EntryId; data: Notice }[] = [];
					let previousLast = 0;
					let cursor: Parameters<typeof api.entries>[2];
					do {
						const page = await api.entries({ minEntryId: run.first, maxEntryId: run.last, order: "ascending" }, 128, cursor, ctx);
						for (const entry of page.items) {
							if (entry.conversationId !== api.conversationId) continue;
							// A manual Continue can reuse the bounds of an interrupted run. Don't count it twice.
							if (TurnStatsEntry.is(entry)) {
								previousLast = Math.max(previousLast, entry.data.lastEntry);
							} else if (CacheWarning.is(entry)) {
								misses.push({ id: entry.id, data: entry.data });
							} else if (ToolResultEntry.is(entry)) {
								for (const message of entry.model ?? []) {
									if (message.role === "toolResult") tools.push({ id: entry.id, ms: message.durationMs });
								}
							} else if (entry.kind === AssistantEntry.kind) {
								for (const message of entry.model ?? []) {
									if (message.role === "assistant") responses.push({ id: entry.id, taskId: entry.byTaskId, message });
								}
							}
						}
						cursor = page.next;
					} while (cursor !== undefined);
					// The run can hand off to a new generation task between tool rounds.
					const current = responses.filter(({ id }) => id > previousLast);
					const firstGeneration = current[0]?.taskId;
					const first = firstGeneration === undefined || firstGeneration === run.taskId
						? task : await open.durable.getTask(firstGeneration, ctx);
					if (!current.length) return;
					const total = await open.durable.usage(ctx).then(sessionTotal, () => null);
					const rows = matchMisses(current, misses.filter(({ id }) => id > previousLast));
					const summary = summarize(
						current.map(({ message }) => message), first?.startedAt, endedAt,
						tools.filter(({ id }) => id > previousLast).map(({ ms }) => ms),
						rows.map(row => row.extraUsd), total,
					);
					if (!summary) return;
					if (summary.details) summary.details.missRows = rows;
					const { last: lastEntry } = run;
					const conversation = await open.durable.conversation(api.conversationId, ctx);
					await conversation?.commit((tx) => tx.appendEntry(TurnStatsEntry, api.conversationId, { data: { ...summary, lastEntry } }), ctx);
				},
			})],
		})]);
	});
});
