import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { testServer, testHarness, TEST_MODEL_PROVIDER } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { TOOL, Tree } from "../worker.ts";
const root = fileURLToPath(new URL("../", import.meta.url));
const ask = (task: string) => fauxAssistantMessage([fauxToolCall(TOOL, { task })], { stopReason: "toolUse" });
const text = (value: string) => fauxAssistantMessage([fauxText(value)]);
it("delegates twice without pi.subagents", async () => {
	const t = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, ctx);
	try {
		const h = await testHarness(t, { plugins: [root], settings: "agent thing" }, ctx);
		try {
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
				h.results().map((r) => JSON.parse(r.text)),
				[{ name: "Lead", text: "lead result" }],
			);
			await h.restart(ctx);
			h.respond([ask("second lead"), text("done")]);
			await h.ask("again", ctx);
			assert.match(h.results().at(-1)!.text, /Delegation quota reached/);
			assert.deepEqual(await (await h.harness(ctx)).durable.snapshot(Tree, ctx), tree);
			assert.deepEqual(h.errors, []);
		} finally {
			await h.close(ctx);
		}
	} finally {
		await t.close(ctx);
	}
});
