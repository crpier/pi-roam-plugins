import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { zstdDecompressSync } from "node:zlib";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import {
	type Api,
	CompactionEntry,
	type CompactionResult,
	type ConversationStreamOptions,
	createModels,
	createProvider,
	createRegistry,
	GenerationTask,
	Harness,
	hook,
	LiveDoc,
	loadProvider,
	MemoryStorage,
	type Model,
	openAIResponsesApi,
	type TaskId,
} from "@earendil-works/pi-roam/v1/worker";
import { compactionExtension } from "../compaction.ts";

const SUMMARY = `## Goal and constraints
Ship the requested change.
## Decisions and rationale
Keep the original transcript.
## Work state and verification
Tests passed.
## Blockers and open questions
None.
## Next steps
Rerun the release check.
## Critical references
src/main.ts`;

const responsesModel: Model<"openai-responses"> = {
	id: "astra-fixture",
	name: "Astra fixture",
	api: "openai-responses",
	provider: "openai",
	baseUrl: "https://example.invalid/v1",
	input: ["text"],
	reasoning: true,
	contextWindow: 100_000,
	maxTokens: 10_000,
	cost: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
	compat: { supportsMidConvoEffort: true, supportsMidConvoSystemMessages: true },
};

type Body = {
	input: unknown[];
	tools?: unknown;
	prompt_cache_key?: string;
	max_output_tokens?: number;
	tool_choice?: string;
};
type FetchResult = { text: string; cached?: number; incomplete?: boolean };

function sse({ text, cached = 0, incomplete = false }: FetchResult, n: number): Response {
	const content = { type: "output_text", text, annotations: [] };
	const item = { type: "message", id: `msg_${n}`, role: "assistant", status: "completed", content: [content] };
	const type = incomplete ? "response.incomplete" : "response.completed";
	const events = [
		{ type: "response.output_item.added", output_index: 0, item: { ...item, content: [] } },
		{ type: "response.content_part.added", output_index: 0, content_index: 0, part: { ...content, text: "" } },
		{ type: "response.output_text.delta", output_index: 0, content_index: 0, delta: text },
		{ type: "response.output_item.done", output_index: 0, item },
		{
			type,
			response: {
				id: `resp_${n}`,
				output: [item],
				status: incomplete ? "incomplete" : "completed",
				...(incomplete ? { incomplete_details: { reason: "max_output_tokens" } } : {}),
				usage: {
					input_tokens: 3000,
					input_tokens_details: { cached_tokens: cached },
					output_tokens: 80,
					total_tokens: 3080,
				},
			},
		},
	];
	return new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""), {
		headers: { "content-type": "text/event-stream" },
	});
}

async function fixture(
	t: TestContext,
	override?: (body: Body, signal: AbortSignal) => Promise<FetchResult> | FetchResult,
	codex = false,
) {
	const model: Model<Api> = codex
		? { ...responsesModel, api: "openai-codex-responses", provider: "openai-codex" }
		: responsesModel;
	const models = createModels();
	const requests: Body[] = [];
	const events: Parameters<Parameters<typeof compactionExtension>[0]["log"]>[0][] = [];
	const streamOptions: ConversationStreamOptions = { cacheRetention: "short", maxRetries: 0, transport: "sse" };
	const api = codex ? await loadProvider("openai-codex") : openAIResponsesApi();
	assert.ok(api);
	// The fake transport never authenticates; the Codex serializer only reads this fixture claim for its headers.
	const apiKey = codex
		? `fixture.${Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "test" } })).toString("base64url")}.fixture`
		: "fixture";
	const mockFetch: typeof fetch = async (input, init) => {
		const request = new Request(input, init);
		const body = (
			request.headers.get("content-encoding") === "zstd"
				? JSON.parse(zstdDecompressSync(Buffer.from(await request.arrayBuffer())).toString())
				: await request.json()
		) as Body;
		requests.push(body);
		const result = await override?.(body, request.signal);
		return sse(
			result ?? (body.tool_choice === "none" ? { text: SUMMARY, cached: 2944 } : { text: "Working answer." }),
			requests.length,
		);
	};
	models.setProvider(
		createProvider({
			id: model.provider,
			models: [model],
			auth: { apiKey: { name: "test", resolve: async () => ({ auth: { apiKey } }) } },
			api: {
				...api,
				streamSimple: (chosen, context, options) =>
					api.streamSimple(chosen, context, { ...options, fetch: mockFetch }),
			},
		}),
	);
	const registry = createRegistry();
	registry.install({
		name: "test.tools",
		tools: [
			{
				name: "example_tool",
				description: "Fixture tool",
				parameters: { type: "object", properties: {} },
				execute: async () => ({
					content: [{ type: "text" as const, text: "Unused in this fixture" }],
					isError: false,
				}),
			},
		],
	});
	let harness: Harness | undefined;
	registry.install(
		compactionExtension({ harness: () => harness, stream: () => streamOptions, log: (event) => events.push(event) }),
	);
	const opened = await Harness.open(
		new MemoryStorage(),
		{
			models,
			registry,
			settings: {
				stream: streamOptions,
				compaction: { enabled: false, keepRecentTokens: 180 },
			},
		},
		ctx,
	);
	harness = opened;
	t.after(() => opened.close(ctx));
	const conversation = await opened.root(ctx, {
		agent: {
			model: { provider: model.provider, modelId: model.id },
			thinkingLevel: "medium",
			instructions: "Engineering assistant instructions.",
		},
	});
	async function ask(label: string) {
		const submission = await conversation.submit(
			{ type: "input", content: `Turn ${label}. ${"details ".repeat(220)}` },
			ctx,
		);
		const settled = await submission.wait(ctx);
		assert.equal(settled.status, "done", JSON.stringify(settled));
		await conversation.waitForIdle(ctx);
	}
	async function compact(instructions?: string) {
		const id = await conversation.compact(instructions, ctx);
		return opened.waitForTask(id, ctx);
	}
	return { harness: opened, conversation, requests, events, ask, compact, registry };
}

test("Durable manual compaction reuses the actual Responses prefix, records spend, and consolidates on repeat", async (t) => {
	const { ask, compact, conversation, requests, events, harness } = await fixture(t);
	await ask("one");
	await ask("two");
	await compact("Preserve src/main.ts and the release blocker.");
	assert.equal(requests.length, 3);
	const [regular, summary] = requests.slice(-2);
	assert.equal(summary.tool_choice, "none");
	assert.deepEqual(summary.input.slice(0, regular.input.length), regular.input);
	assert.ok(Array.isArray(regular.tools) && regular.tools.length > 0);
	assert.deepEqual(summary.tools, regular.tools);
	assert.equal(summary.prompt_cache_key, regular.prompt_cache_key);
	assert.equal(summary.max_output_tokens, 4000);
	assert.match(JSON.stringify(summary.input.slice(regular.input.length)), /Preserve src\/main.ts/);
	assert.equal(events[0].path, "cached-prefix");
	assert.equal(events[0].cacheReadTokens, 2944);
	assert.equal(events[0].uncachedInputTokens, 56);
	assert.equal(events[0].outputTokens, 80);
	assert.equal(events[0].cacheHitRatio, 2944 / 3000);
	assert.ok(events[0].durationMs >= 0);
	assert.equal(Object.values((await harness.usage(ctx)).models)[0].totalTokens, 9240);
	const first = await conversation.context(ctx);
	assert.equal(first.head?.kind, CompactionEntry.kind);
	assert.ok(first.messages.some((m) => m.role === "user" && JSON.stringify(m.content).includes("Turn two")));
	assert.ok(!JSON.stringify(first.messages).includes("Turn one"));

	await ask("three");
	await ask("four");
	await compact();
	const again = await conversation.context(ctx);
	assert.equal(events[1].path, "cached-prefix");
	assert.equal(again.entries.filter((entry) => entry.kind === CompactionEntry.kind).length, 1);
	assert.match(JSON.stringify(requests.at(-1)?.input), /Consolidate the previous checkpoint/);
	assert.equal((JSON.stringify(again.messages).match(/## Goal and constraints/g) ?? []).length, 1);
});

test("length-stopped summaries are billed but not placed; native fallback still runs", async (t) => {
	const f = await fixture(t, (body) =>
		body.tool_choice === "none" ? { text: SUMMARY, cached: 2944, incomplete: true } : { text: "Native or regular." },
	);
	await f.ask("one");
	await f.ask("two");
	await f.compact();
	assert.equal(f.requests.length, 4);
	assert.equal(f.events[0].path, "native-fallback");
	assert.equal(f.events[0].detail, "provider_length");
	assert.equal(f.events[0].cacheReadTokens, 2944);
	assert.equal(Object.values((await f.harness.usage(ctx)).models)[0].totalTokens, 12320);
	assert.match(JSON.stringify((await f.conversation.context(ctx)).head), /Native or regular/);
});

test(
	"manual cancellation aborts the provider request and does not place or retry a summary",
	{ timeout: 5000 },
	async (t) => {
		const dispatched = Promise.withResolvers<void>();
		const aborted = Promise.withResolvers<void>();
		const f = await fixture(t, async (body, signal) => {
			if (body.tool_choice !== "none") return { text: "Working answer" };
			dispatched.resolve();
			await new Promise<void>((_resolve, reject) => {
				signal.addEventListener(
					"abort",
					() => {
						aborted.resolve();
						reject(signal.reason);
					},
					{ once: true },
				);
			});
			throw new Error("unreachable");
		});
		await f.ask("one");
		await f.ask("two");
		const id = await f.conversation.compact(undefined, ctx);
		await dispatched.promise;
		await f.harness.abortTask(id, ctx);
		await aborted.promise;
		assert.equal((await f.harness.waitForTask(id, ctx)).state.outcome?.status, "aborted");
		assert.equal(f.requests.length, 3);
		assert.equal(f.events[0].path, "cancelled");
		assert.equal((await f.conversation.context(ctx)).head, undefined);
	},
);

test("a wire mismatch falls back before dispatching the speculative request", async (t) => {
	const f = await fixture(t);
	f.registry.install({
		name: "test.ephemeral-message",
		hooks: [
			hook(GenerationTask, {
				beforeRequest: ({ messages }) => ({
					messages: [{ role: "user", content: "An ephemeral request-only prefix", timestamp: 0 }, ...messages],
				}),
			}),
		],
	});
	await f.ask("one");
	await f.ask("two");
	await f.compact();
	assert.equal(f.requests.length, 3); // Two generation requests, then native compaction, no extra paid attempt.
	assert.equal(f.events[0].detail, "prefix_mismatch");
	assert.equal(f.events[0].path, "native-fallback");
	assert.equal(f.requests[2].prompt_cache_key, undefined);
	assert.equal((await f.conversation.context(ctx)).head?.kind, CompactionEntry.kind);
});

test(
	"threshold compaction stays in the background while an ordinary generation finishes",
	{ timeout: 5000 },
	async (t) => {
		const dispatched = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		const f = await fixture(t, async (body) => {
			if (body.tool_choice !== "none") return { text: "Working answer" };
			dispatched.resolve();
			await release.promise;
			return { text: SUMMARY, cached: 2944 };
		});
		await f.ask("one");
		await f.ask("two");
		await f.conversation.configure(
			{
				compaction: {
					enabled: true,
					reserveTokens: 2000,
					backgroundTokens: 96_000,
					keepRecentTokens: 180,
				},
			},
			ctx,
		);
		try {
			const generation = f.ask("three");
			await dispatched.promise;
			await generation;
			const live = await f.harness.snapshot(LiveDoc, f.conversation.id, ctx);
			const compaction = live?.compactions?.[0];
			assert.equal(compaction?.trigger, "threshold");
			assert.equal(compaction.blocking, false);
			assert.equal((await f.conversation.context(ctx)).head, undefined);
			release.resolve();
			const receipt = await f.harness.waitForTask(compaction.taskId as TaskId<CompactionResult>, ctx);
			assert.equal(receipt.state.outcome?.status, "completed");
			assert.match(JSON.stringify((await f.conversation.context(ctx)).messages), /Turn three/);
			assert.equal(f.events[0].path, "cached-prefix");
		} finally {
			release.resolve();
		}
	},
);

test("Codex SSE preserves the Responses input and tool definitions", async (t) => {
	const f = await fixture(t, undefined, true);
	await f.ask("one");
	await f.ask("two");
	await f.compact();
	assert.equal(f.requests.length, 3);
	const [, regular, summary] = f.requests;
	assert.equal(summary.tool_choice, "none");
	assert.equal(summary.prompt_cache_key, regular.prompt_cache_key);
	assert.deepEqual(summary.input.slice(0, regular.input.length), regular.input);
	assert.deepEqual(summary.tools, regular.tools);
	assert.equal(f.events[0].path, "cached-prefix");
});
