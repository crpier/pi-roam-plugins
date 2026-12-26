import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { builtInPlugin, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { ROOT_CONVERSATION_ID, fauxAssistantMessage as say, fauxToolCall as call } from "@earendil-works/pi-roam/v1/worker";
import { instructions } from "../instructions.ts";

const plugin = join(import.meta.dirname, "..");
const expected = `<worktrees>\n${instructions}\n</worktrees>`;

test("static policy reaches the main agent, survives restart and is absent without the worker facet", async () => {
	const server = await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER] }, ctx);
	try {
		let baseline: string[] | undefined;
		for (const enabled of [true, false]) {
			const h = await testHarness(server, { plugins: enabled ? [plugin] : [] }, ctx);
			try {
				for (const restart of [false, true]) {
					if (restart) await h.restart(ctx);
					h.respond([say("ok")]);
					await h.ask("Hello", ctx);
					assert.equal(h.sections().get("worktrees"), enabled ? expected : undefined);
					const root = await (await h.harness(ctx)).durable.conversation(ROOT_CONVERSATION_ID, ctx);
					assert.ok(root);
					const agent = await root.agent(ctx);
					const tools = [...agent.tools, ...agent.callable, ...agent.deferred].map(t => t.name).sort();
					baseline ??= tools;
					assert.deepEqual(tools, baseline);
				}
			} finally { await h.close(ctx); }
		}
	} finally { await server.close(ctx); }
});

test("native fresh subagent receives the same section on its first request", { timeout: 30000 }, async () => {
	const server = await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER] }, ctx);
	try {
		const h = await testHarness(server, { plugins: [plugin, builtInPlugin("subagents")], settings: "agent thing" }, ctx);
		try {
			let section;
			const code = 'return await tools.pi__subagents__tools__spawn({ name: "reviewer", task: "Review by ref", context: "fresh", once: true })';
			h.respond([
				say(call("codemode", { code }), { stopReason: "toolUse" }),
				({ messages }) => {
					for (const message of messages) {
						if (message.role === "system" && message.sections?.worktrees) section = message.sections.worktrees;
					}
					return say("review complete");
				},
				say("done"),
			]);
			await h.ask("Delegate the review", ctx);
			const result = h.results().find(r => r.tool === "codemode");
			assert.ok(result && !result.isError, JSON.stringify(h.results()));
			assert.match(result.text, /review complete/);
			assert.equal(section, expected);
		} finally { await h.close(ctx); }
	} finally { await server.close(ctx); }
});
