import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { SubagentToolsKind } from "@earendil-works/pi-roam/v1/subagents";
import { builtInPlugin, owner, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { DelegationKind } from "../contract.ts";
import { TOOL, Tree } from "../worker.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const ask = (task: string) =>
	fauxAssistantMessage([fauxToolCall(TOOL, { task, wait: true })], { stopReason: "toolUse" });
const text = (value: string) => fauxAssistantMessage([fauxText(value)]);
async function enabledHarness(run: (h: Awaited<ReturnType<typeof testHarness>>) => Promise<void>) {
	const t = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, ctx);
	try {
		const principal = await owner(t, ctx);
		const things = await t.host.get(Things, {}, ctx);
		const h = await testHarness(t, { plugins: [root, builtInPlugin("subagents")], settings: "agent thing" }, ctx);
		await makeThing(
			things,
			SubagentToolsKind,
			{
				workspace: h.session,
				name: "Subagents",
				input: { enabled: false },
				by: { kind: "person", person: principal.person },
			},
			ctx,
		);
		try {
			h.respond([ask("no opt-in"), text("denied")]);
			await h.ask("should deny", ctx);
			assert.match(h.results().at(-1)!.text, /not available/);
			const { thing } = await makeThing(
				things,
				DelegationKind,
				{
					workspace: h.session,
					name: "Delegation",
					input: { enabled: true },
					by: { kind: "person", person: principal.person },
				},
				ctx,
			);
			await h.held(thing, () => true, withAbortSignal(AbortSignal.timeout(10000), ctx));
			await run(h);
			assert.deepEqual(h.errors, []);
		} finally {
			await h.close(ctx);
		}
	} finally {
		await t.close(ctx);
	}
}
it("delegates twice with native operational tools off", () =>
	enabledHarness(async (h) => {
		const seen: string[] = [];
		h.respond([
			ask("lead task"),
			ask("worker task"),
			ask("forbidden"),
			({ messages }) => {
				seen.push(JSON.stringify(messages.at(-1)));
				return text("worker result");
			},
			({ messages }) => {
				seen.push(JSON.stringify(messages.at(-1)));
				return text("lead result");
			},
			text("done"),
		]);
		await h.ask("start", ctx);
		assert.match(seen[0], /Tool crpier_delegate is not available/);
		assert.match(seen[1], /worker result/);
		assert.doesNotMatch(seen[1], /"isError":true/);
		const tree = await (await h.harness(ctx)).durable.snapshot(Tree, ctx);
		assert.equal(tree?.edges.length, 2);
		assert.equal(tree.edges[0].child, tree.edges[1].parent);
		assert.deepEqual(
			tree.edges.map((e) => e.depth),
			[1, 2],
		);
		assert.deepEqual(
			h
				.results()
				.slice(-1)
				.map((r) => JSON.parse(r.text)),
			[{ name: "Lead", text: "lead result", conversation: tree.edges[0].child, state: "answered" }],
		);
		await h.restart(ctx);
		h.respond([
			fauxAssistantMessage([fauxToolCall(TOOL, { task: "test", name: "Lead" })], { stopReason: "toolUse" }),
			text("done"),
		]);
		await h.ask("again", ctx);
		assert.match(h.results().at(-1)!.text, /unused name/);
		assert.deepEqual(await (await h.harness(ctx)).durable.snapshot(Tree, ctx), tree);
	}));

it("waits for the Lead's synthesis after an asynchronous Worker report", () =>
	enabledHarness(async (h) => {
		// A queued tool result and the new worker's first request may arrive in either order.
		const replies: string[] = [];
		const reply = (last: unknown) => {
			const message = JSON.stringify(last);
			if (message.includes("worker evidence")) {
				replies.push("report");
				return text("lead synthesis");
			}
			if (message.includes("inspect sample")) {
				replies.push("worker");
				return text("worker evidence");
			}
			if (message.includes("lead synthesis")) {
				replies.push("main");
				return text("done");
			}
			replies.push("progress");
			return text("still waiting");
		};
		h.respond([
			ask("manage sample"),
			fauxAssistantMessage([fauxToolCall(TOOL, { task: "inspect sample" })], { stopReason: "toolUse" }),
			({ messages }) => reply(messages.at(-1)),
			({ messages }) => reply(messages.at(-1)),
			({ messages }) => reply(messages.at(-1)),
			({ messages }) => reply(messages.at(-1)),
		]);
		await h.ask("background delegation", withAbortSignal(AbortSignal.timeout(15000), ctx));
		const tree = await (await h.harness(ctx)).durable.snapshot(Tree, ctx);
		assert.deepEqual(
			tree?.edges.map((e) => [e.wait, e.status, e.summary]),
			[
				[true, "answered", "lead synthesis"],
				[false, "answered", "worker evidence"],
			],
			JSON.stringify(replies),
		);
		assert.equal(JSON.parse(h.results().at(-1)!.text).text, "lead synthesis");
		assert.equal(replies.filter((r) => r === "report").length, 1);
	}));
