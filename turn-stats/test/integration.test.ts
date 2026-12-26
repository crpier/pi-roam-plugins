import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import { testServer, testHarness, TEST_MODEL_PROVIDER } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage } from "@earendil-works/pi-roam/v1/worker";
import { SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { TurnStatsEntry } from "../plugin.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

test("one persisted summary per turn, with cache and cumulative usage", { timeout: 30000 }, async () => {
	const server = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, ctx);
	try {
		const h = await testHarness(server, { plugins: [ROOT] }, ctx);
		try {
			const { durable } = await h.harness(ctx);
			const settings = (await h.host.registry(SessionSettings, ctx)).value;
			assert.ok(settings?.known);
			const conversation = await durable.conversation(conversationId(settings.main), ctx);
			assert.ok(conversation);
			async function summaries() {
				const entries = await conversation!.entries({ order: "ascending" }, 100, undefined, ctx);
				return entries.items.filter(TurnStatsEntry.is).map(e => e.data);
			}
			for (let turn = 1; turn <= 2; turn++) {
				h.respond([fauxAssistantMessage("Done")]);
				await h.ask("Test", ctx);
				// Run-end hooks can finish after the answer and idle signal.
				for (let i = 0; i < 100 && (await summaries()).length < turn; i++) await delay(20);
				assert.equal((await summaries()).length, turn);
			}
			const [a, b] = await summaries();
			assert.ok(a?.details && b?.details);
			assert.ok(a.details.cacheWrite > 0);
			assert.ok(b.details.cacheRead > 0);
			assert.equal(b.details.misses, 0);
			assert.deepEqual(b.details.missRows, []);
			assert.equal(b.details.sessionUsd, a.costUsd + b.costUsd);
		} finally { await h.close(ctx); }
	} finally { await server.close(ctx); }
});
