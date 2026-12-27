import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { testHarness, testServer, TEST_MODEL_PROVIDER } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
const ROOT = fileURLToPath(new URL("../", import.meta.url));
it("manages a schedule across two session workers", { timeout: 45000 }, async (t) => {
	const s = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, ctx);
	const workers: Awaited<ReturnType<typeof testHarness>>[] = [];
	try {
		for (let i = 0; i < 2; i++) workers.push(await testHarness(s, { plugins: [ROOT] }, ctx));
		const call = async (index: number, name: string, args: Parameters<typeof fauxToolCall>[1]) => {
			const w = workers[index]!;
			w.respond([
				fauxAssistantMessage([fauxToolCall(name, args)], { stopReason: "toolUse" }),
				fauxAssistantMessage([fauxText("ok")]),
			]);
			await w.ask("Please manage reminders", ctx);
			const last = w.results().at(-1);
			assert.ok(last && !last.isError, JSON.stringify(last));
			return JSON.parse(last.text);
		};
		const { schedule } = await call(0, "schedule_message", {
			name: "Metrics",
			prompt: "Check adoption",
			schedule: { type: "interval", every_seconds: 3600 },
			target: { type: "current_session" },
		});
		const id = schedule.id;
		assert.equal(schedule.target.session_id, workers[0]!.session);
		assert.equal((await call(1, "list_scheduled_messages", {})).schedules[0].id, id);
		assert.equal((await call(1, "update_scheduled_message", { id, paused: true })).schedule.state, "paused");
		assert.equal((await call(0, "update_scheduled_message", { id, paused: false })).schedule.state, "active");
		assert.equal((await call(1, "cancel_scheduled_message", { id })).schedule.state, "cancelled");
		assert.deepEqual((await call(0, "list_scheduled_messages", {})).schedules, []);
		assert.deepEqual((await call(1, "scheduled_message_history", { id })).history, []);
	} finally {
		for (const w of workers) await w.close(ctx);
		await s.close(ctx);
	}
});

it(
	"recovers the clock on a server restart and delivers into a new session without the original worker",
	{ timeout: 30000 },
	async (t) => {
		let server = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, ctx);
		t.after(() => server.close(ctx));
		const call = async (name: string, args: Parameters<typeof fauxToolCall>[1]) => {
			const w = await testHarness(server, { plugins: [ROOT] }, ctx);
			try {
				w.respond([
					fauxAssistantMessage([fauxToolCall(name, args)], { stopReason: "toolUse" }),
					fauxAssistantMessage("Done"),
				]);
				await w.ask("Manage my scheduled prompts", ctx);
				const result = w.results().at(-1);
				assert.ok(result && !result.isError, result?.text);
				return JSON.parse(result.text);
			} finally {
				await w.close(ctx);
			}
		};
		const at = new Date(Date.now() + 3000).toISOString();
		const { schedule } = await call("schedule_message", {
			name: "Metrics",
			prompt: "Check adoption",
			schedule: { type: "once", at },
			target: { type: "new_session" },
		});
		assert.ok(Date.now() < Date.parse(at));
		server = await server.restart(ctx);
		await new Promise((resolve) => setTimeout(resolve, Math.max(0, Date.parse(at) - Date.now()) + 2000));
		const { history } = await call("scheduled_message_history", { id: schedule.id });
		assert.equal(history.length, 1, JSON.stringify(history));
		assert.ok(!history[0].error, history[0].error);
		assert.ok(history[0].session && history[0].session !== schedule.origin);
		assert.equal(history[0].due, at);
	},
);

it("uses native compaction after a large answer with a future prompt here", { timeout: 30000 }, async (t) => {
	const server = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, ctx);
	t.after(() => server.close(ctx));
	const w = await testHarness(server, { plugins: [ROOT] }, ctx);
	try {
		w.respond([
			fauxAssistantMessage(
				fauxToolCall("schedule_message", {
					name: "Metrics",
					prompt: "Check metrics",
					target: { type: "current_session" },
					schedule: { type: "interval", every_seconds: 3600 },
				}),
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Scheduled"),
			fauxAssistantMessage("Reviewed"),
			fauxAssistantMessage("Synthetic checkpoint"),
		]);
		await w.ask("Schedule a check", ctx);
		assert.equal(w.results().at(-1)?.isError, false);
		const root = await (await w.harness(ctx)).durable.root(ctx);
		await w.ask("data".repeat(80500), ctx);
		for (let i = 0; i < 100; i++) {
			const view = await root.context(ctx);
			if (view.head !== undefined) {
				assert.match(JSON.stringify(view.entries[0]), /Synthetic checkpoint/);
				return;
			}
			await new Promise((resolve) => setTimeout(resolve, 30));
		}
		assert.fail(`No native summary: ${JSON.stringify(w.errors)}`);
	} finally {
		await w.close(ctx);
	}
});
