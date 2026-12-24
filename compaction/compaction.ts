import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/pi-roam/v1";
import {
	type Api,
	type AssistantMessage,
	type CompactionHooks,
	CompactionTask,
	type ConversationId,
	type ConversationStreamOptions,
	type EntryId,
	type Extension,
	GenerationTask,
	type Harness,
	type HookApi,
	hook,
	type Model,
	ProviderDoc,
	recordUsage,
	type TaskId,
	type Usage,
} from "@earendil-works/pi-roam/v1/worker";
import { capturePrefix, type GuardFailure, guardPayload, MIN_CACHE_TOKENS, type Prefix } from "./prefix.ts";
import { checkpointPrompt, OUTPUT_CAP, usableSummary } from "./prompt.ts";

const MAX_SEEDS = 32;
const MAX_SEED_AGE_MS = 5 * 60_000;
const ATTEMPT_TIMEOUT_MS = 180_000;

type Source = { task: TaskId; prefix: Prefix; model: string; at: number };
type Seed = Source & { input: number };
type Inspect = Parameters<CompactionHooks["beforeCompact"]>[0];
type Metrics = {
	event: "pi-roam-compaction";
	conversationId: ConversationId;
	taskId: TaskId;
	trigger: Inspect["reason"];
	path: "cached-prefix" | "native-fallback" | "cancelled";
	detail: string;
	durationMs: number;
	modelDurationMs?: number;
	modelId?: string;
	api?: Api;
	seedPromptTokens?: number;
	promptTokens?: number;
	cacheReadTokens?: number;
	cacheWriteTokens?: number;
	uncachedInputTokens?: number;
	outputTokens?: number;
	reasoningTokens?: number;
	cacheHitRatio?: number | null;
};

type Host = {
	harness(): Harness | undefined;
	stream(): ConversationStreamOptions | undefined;
	log(event: Metrics): void;
};

function supported(model: Model<Api>): boolean {
	return model.api === "openai-responses" || model.api === "openai-codex-responses";
}

function identity(model: Model<Api>): string {
	return JSON.stringify([model.provider, model.id, model.api, model.baseUrl]);
}

function boundedSet<T>(map: Map<ConversationId, T>, key: ConversationId, value: T): void {
	map.delete(key);
	map.set(key, value);
	if (map.size > MAX_SEEDS) {
		const oldest = map.keys().next().value;
		if (oldest !== undefined) map.delete(oldest);
	}
}

function sameRange(entries: readonly { id: EntryId }[], cut: Inspect): boolean {
	return (
		entries[cut.entries.length]?.id === cut.firstKept && cut.entries.every((entry, i) => entry.id === entries[i]?.id)
	);
}

function promptTokens(usage: Usage): number {
	return usage.input + usage.cacheRead + usage.cacheWrite;
}

export function compactionExtension(host: Host): Extension {
	const pending = new Map<ConversationId, Source>();
	const seeds = new Map<ConversationId, Seed>();
	return {
		name: "pi-roam-compaction.checkpoints",
		hooks: [
			hook(GenerationTask, {
				beforeProviderRequest: ({ model, payload }, api) => {
					const captured = supported(model) ? capturePrefix(payload) : undefined;
					if (captured)
						boundedSet(pending, api.conversationId, {
							task: api.taskId,
							prefix: captured,
							model: identity(model),
							at: api.now(),
						});
					else pending.delete(api.conversationId);
					return undefined;
				},
				afterResponse: (message, api) => {
					const sent = pending.get(api.conversationId);
					if (sent?.task !== api.taskId) return;
					pending.delete(api.conversationId);
					const input = promptTokens(message.usage);
					if (
						(message.stopReason === "stop" ||
							message.stopReason === "toolUse" ||
							message.stopReason === "length") &&
						Number.isSafeInteger(input) &&
						input >= MIN_CACHE_TOKENS
					) {
						boundedSet(seeds, api.conversationId, { ...sent, input });
					}
				},
			}),
			hook(CompactionTask, {
				beforeCompact: (cut, api, context) => summarize(cut, api, context, host, seeds.get(api.conversationId)),
			}),
		],
	};
}

async function summarize(cut: Inspect, api: HookApi, context: Context, host: Host, seed: Seed | undefined) {
	const started = performance.now();
	let modelDurationMs: number | undefined;
	let selected: Model<Api> | undefined;
	let response: AssistantMessage | undefined;
	let path: Metrics["path"] = "native-fallback";
	let detail = "hook_error";
	function fallback(reason: string): undefined {
		detail = reason;
		return undefined;
	}
	try {
		context.abortSignal?.throwIfAborted();
		if (cut.reason === "overflow") return fallback("overflow");
		const agent = await api.agent(context);
		const ref = agent.model;
		const models = api.models;
		const model = ref && models.getModel(ref.provider, ref.modelId);
		selected = model;
		if (!model || !supported(model)) return fallback("unsupported_model");
		const age = seed && api.now() - seed.at;
		if (!seed || age === undefined || age < 0 || age > MAX_SEED_AGE_MS) return fallback("no_recent_seed");
		if (seed.model !== identity(model)) return fallback("model_changed");
		const harness = host.harness();
		if (!harness) return fallback("harness_unavailable");
		const { deferred, ...stream } = host.stream() ?? {};
		if (deferred || stream.cacheRetention === "none") return fallback("stream_settings");
		const conversation = await harness.conversation(api.conversationId, context);
		const view = await conversation?.context(context);
		if (!view || !sameRange(view.entries, cut)) return fallback("range_changed");
		const sessionId = (await api.snapshot(ProviderDoc, api.conversationId, context))?.sessionId;
		if (!sessionId) return fallback("no_provider_session");
		const cap = Math.min(OUTPUT_CAP, model.maxTokens);
		if (!Number.isSafeInteger(cap) || cap < 1000 || seed.input + cap + 1024 > model.contextWindow) {
			return fallback("insufficient_room");
		}
		const prompt = checkpointPrompt(cap, cut.instructions);
		const deadline = AbortSignal.timeout(ATTEMPT_TIMEOUT_MS);
		const signal = context.abortSignal ? AbortSignal.any([context.abortSignal, deadline]) : deadline;
		signal.throwIfAborted();
		let refused: GuardFailure | "destination_changed" | undefined;
		let verified = false;
		const attemptStart = performance.now();
		try {
			response = await models.completeSimple(
				model,
				{
					messages: [
						...view.messages,
						{ role: "user", content: [{ type: "text", text: prompt }], timestamp: api.now() },
					],
				},
				{
					...stream,
					// Avoid mutating Codex's ordinary websocket continuation while a background generation is in flight.
					transport: "sse",
					maxRetries: 0,
					maxTokens: cap,
					sessionId,
					telemetry: context.telemetry,
					signal,
					...(agent.thinkingLevel === "off" ? {} : { reasoning: agent.thinkingLevel }),
					onPayload: (payload, sent) => {
						signal.throwIfAborted();
						const guarded =
							sent.api === model.api && sent.baseUrl === model.baseUrl
								? guardPayload(payload, seed.prefix, prompt, {
										input: seed.input,
										contextWindow: model.contextWindow,
										cap,
									})
								: { refusal: "destination_changed" as const };
						if ("refusal" in guarded) {
							refused = guarded.refusal;
							throw new Error("Unsafe compaction request; use native compaction instead");
						}
						verified = true;
						return guarded.payload;
					},
				},
			);
		} catch {
			context.abortSignal?.throwIfAborted();
			return fallback(refused ?? (deadline.aborted ? "timeout" : "request_error"));
		} finally {
			modelDurationMs = Math.round(performance.now() - attemptStart);
		}
		// Record provider-reported spend even if the answer is rejected, or cancellation won after billing.
		// The hook cannot join Durable's placement transaction; use the public ledger in a separate commit.
		const { usage, provider, model: responseModel } = response;
		if (usage.totalTokens > 0 || promptTokens(usage) > 0 || usage.output > 0) {
			detail = "usage_commit_failed";
			await harness.commit(
				(tx) => recordUsage(tx, api.conversationId, "models", `${provider}/${responseModel}`, usage),
				BACKGROUND_CONTEXT,
			);
		}
		context.abortSignal?.throwIfAborted();
		if (refused || !verified) return fallback(refused ?? "payload_not_verified");
		if (deadline.aborted) return fallback("timeout");
		if (response.stopReason !== "stop") return fallback(`provider_${response.stopReason}`);
		const text = response.content
			.flatMap((part) => (part.type === "text" ? [part.text] : []))
			.join("\n")
			.trim();
		if (
			response.content.some((part) => part.type === "toolCall") ||
			usage.output > cap ||
			text.length > 24000 ||
			!usableSummary(text)
		) {
			return fallback("unusable_summary");
		}
		path = "cached-prefix";
		detail = "summary_returned";
		return { kind: "summary" as const, summary: text };
	} catch (error) {
		if (!context.abortSignal?.aborted) return undefined;
		path = "cancelled";
		detail = "aborted";
		throw error;
	} finally {
		const usage = response?.usage;
		const input = usage && promptTokens(usage);
		host.log({
			event: "pi-roam-compaction",
			conversationId: api.conversationId,
			taskId: api.taskId,
			trigger: cut.reason,
			path,
			detail,
			durationMs: Math.round(performance.now() - started),
			modelDurationMs,
			modelId: selected?.id,
			api: selected?.api,
			seedPromptTokens: seed?.input,
			...(usage === undefined
				? {}
				: {
						promptTokens: input,
						cacheReadTokens: usage.cacheRead,
						cacheWriteTokens: usage.cacheWrite,
						uncachedInputTokens: usage.input,
						outputTokens: usage.output,
						reasoningTokens: usage.reasoning,
						cacheHitRatio: input ? usage.cacheRead / input : null,
					}),
		});
	}
}
