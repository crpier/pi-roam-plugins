import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, sessionOf, uuidv7 } from "@earendil-works/pi-roam/v1";
import type { ModelId } from "@earendil-works/pi-roam/v1/providers";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	owner,
	TEST_MODEL_PROVIDER,
	testHarness,
	testModelProvider,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { busy, deliver, workspaceOf } from "../delivery.ts";
import { schedulerPlugin } from "../plugin.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

it(
	"delivers follow-ups to a busy worker, deduplicates retries and advances Threads activity",
	{ timeout: 30_000 },
	async (t) => {
		// Scheduler must deliver without Transcript or the apps that require it.
		const server = await testServer(
			{
				leaveOut: ["transcript", "coding", "onboarding"],
				plugins: [ROOT, TEST_MODEL_PROVIDER],
				idleMs: 30_000,
			},
			context,
		);
		t.after(() => server.close(context));
		const by = await owner(server, context);
		const { host } = server;
		const things = await host.get(Things, {}, context);
		const workspace = await things.pi({}, context);
		// Use a real session worker, including its SessionControl and activity reporter. Only the model is fake.
		const provider = await testModelProvider(
			server,
			{
				workspace,
				by,
				script: [...Array(8).fill(callAnswer("list_scheduled_messages", {})), "first answer", "second answer"],
			},
			context,
		);
		const made = await makeWorkspace(
			things,
			SessionWorkspace,
			{
				workspace,
				name: "Metrics",
				by: { kind: "person", person: by.person },
				input: { model: { provider, model: "faux-1" as ModelId, thinking: "off" } },
			},
			context,
		);
		const session = sessionOf(made.workspace);
		assert.equal(await workspaceOf(host, session), workspace);
		const control = await host.get(SessionControl, { session }, context);
		const facts = async () => (await things.factsOf({ rows: [session] }, context))[0];

		await control.send(
			{ requestId: uuidv7(), text: "Start", author: { kind: "person", person: by.person, name: by.name } },
			context,
		);
		assert.equal((await control.answer({}, context)).state, "working");
		const input = { owner: by.person, session, workspace, requestId: uuidv7(), text: "Check metrics" };
		const send = () => deliver(host, input, async (id) => assert.equal(id, session));
		assert.equal(await send(), session);
		assert.equal(await busy(host, session, input.requestId), "queued");
		assert.equal(await send(), session);
		while ((await busy(host, session, input.requestId)) !== "done") await delay(20, undefined, { signal: t.signal });
		const { answers } = await control.answer({ entries: 100 }, context);
		assert.deepEqual(answers.map((a) => a.text).sort(), ["first answer", "second answer"]);
		assert.deepEqual(answers.find((a) => a.text === "second answer")?.author, {
			kind: "plugin",
			plugin: schedulerPlugin.name,
			name: "Scheduler",
		});
		// Let the previous run's facts land before simulating a settle. Threads records
		// max(Date.now(), touchedAt); only a newer message should bring the row back.
		const lastAnswer = Math.max(...answers.map((a) => a.at));
		while (((await facts())?.touchedAt ?? 0) < lastAnswer) await delay(20, undefined, { signal: t.signal });
		const settledAt = Math.max(Date.now(), (await facts())!.touchedAt);
		const source = await testHarness(server, { plugins: [ROOT] }, context);
		try {
			const at = new Date(Date.now() + 1500).toISOString();
			source.respond([
				fauxAssistantMessage(
					[
						fauxToolCall("schedule_message", {
							name: "Report",
							prompt: "Refresh report",
							target: { type: "existing_session", session_id: session },
							schedule: { type: "once", at },
						}),
					],
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage("Scheduled"),
			]);
			await source.ask("Schedule my report", context);
			const result = source.results().at(-1);
			assert.ok(result && !result.isError, result?.text);
			const { schedule } = JSON.parse(result.text);
			assert.equal(schedule.next_at, at);
			while (((await facts())?.touchedAt ?? 0) <= settledAt) await delay(20, undefined, { signal: t.signal });
			while ((await control.answer({}, context)).state === "working")
				await delay(20, undefined, { signal: t.signal });
			const delivered = (await control.answer({ entries: 100 }, context)).answers;
			assert.equal(delivered.length, 3);
			assert.equal(delivered.filter((a) => a.author?.kind === "plugin").length, 2);
			source.respond([
				fauxAssistantMessage([fauxToolCall("scheduled_message_history", { id: schedule.id })], {
					stopReason: "toolUse",
				}),
				fauxAssistantMessage("Delivered"),
			]);
			await source.ask("Check my report history", context);
			const history = JSON.parse(source.results().at(-1)!.text).history;
			assert.equal(history.length, 1);
			assert.equal(history[0].session, session);
		} finally {
			await source.close(context);
		}
	},
);

it("uses native compaction after a large answer with a future prompt here", { timeout: 30000 }, async (t) => {
	// Lower the threshold below native auto-compaction and accelerate the idle clock in a disposable copy of the plugin.
	const plugin = await mkdtemp(`${ROOT}../idle-test-`);
	t.after(() => rm(plugin, { recursive: true, force: true }));
	await cp(ROOT, plugin, { recursive: true, filter: (path) => !path.endsWith("node_modules") });
	const file = `${plugin}/idle.ts`;
	await writeFile(file, (await readFile(file, "utf8")).replace("30 * 60_000", "1800").replace("80_000", "25_000"));
	const server = await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER] }, context);
	t.after(() => server.close(context));
	const by = await owner(server, context);
	const { host } = server;
	const things = await host.get(Things, {}, context);
	const workspace = await things.pi({}, context);
	// Use a real session worker, including its SessionControl and activity reporter. Only the model is fake.
	const provider = await testModelProvider(
		server,
		{
			workspace,
			by,
			script: [
				"initial",
				callAnswer("schedule_message", {
					name: "Metrics",
					prompt: "Check metrics",
					target: { type: "current_session" },
					schedule: { type: "once", at: new Date(Date.now() + 3600000).toISOString() },
				}),
				"scheduled",
				"reset",
				"not compacted",
			],
		},
		context,
	);
	const made = await makeWorkspace(
		things,
		SessionWorkspace,
		{
			workspace,
			name: "Metrics",
			by: { kind: "person", person: by.person },
			input: { model: { provider, model: "faux-1" as ModelId, thinking: "off" } },
		},
		context,
	);
	const session = sessionOf(made.workspace);
	assert.equal(await workspaceOf(host, session), workspace);
	const control = await host.get(SessionControl, { session }, context);
	const send = async (text: string) => {
		await control.send(
			{ requestId: uuidv7(), text, author: { kind: "person", person: by.person, name: by.name } },
			context,
		);
		while ((await control.answer({}, context)).state === "working") await delay(20, undefined, { signal: t.signal });
		return (await control.answer({ entries: 100 }, context)).answers.toSorted((a, b) => b.at - a.at)[0]?.text;
	};
	assert.equal(await send("Start"), "initial");
	assert.equal(await send("data".repeat(27000)), "scheduled");
	await delay(900);
	assert.equal(await send("One more thing"), "reset");
	await delay(3400);
	// Faux indexes its script by assistant messages in context. The first is now summarized.
	assert.equal(await send("Follow up"), "reset");
});
