import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { conversationId, inputDraft } from "@earendil-works/pi-roam/v1/harness";
import {
	owner,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { defineDoc, fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { CLEAR_GOAL, GET_GOAL, GoalInput, goal, REPORT, SET_GOAL } from "../plugin.ts";
import { GoalDoc } from "../worker.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
let t: TestServer;
let h: TestHarness;
beforeEach(async () => {
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	h = await testHarness(t, { plugins: [ROOT] }, context);
});
afterEach(async () => {
	try {
		await h?.close(context);
	} finally {
		await t?.close(context);
	}
});

const text = (value: string) => fauxAssistantMessage([fauxText(value)]);
const report = (status: "complete" | "blocked", note: string) =>
	fauxAssistantMessage([fauxToolCall(REPORT, { status, note })], { stopReason: "toolUse" });

const askGoal = () => h.ask("/goal Make a three-item list.", context);

async function state() {
	return (await (await h.harness(context)).durable.snapshot(GoalDoc, context))?.goal ?? null;
}
const clearGoal = () => fauxAssistantMessage([fauxToolCall(CLEAR_GOAL, {})], { stopReason: "toolUse" });
const getGoal = () => fauxAssistantMessage([fauxToolCall(GET_GOAL, {})], { stopReason: "toolUse" });

async function idle() {
	await (await h.harness(context)).durable.waitForIdle(context);
}
async function conversation() {
	const open = await h.harness(context);
	const settings = (await h.host.registry(SessionSettings, context)).value;
	assert.ok(settings?.known);
	return open.durable.conversation(conversationId(settings.main), context);
}
async function inputs() {
	const found = await conversation();
	const entries = await found!.entries({}, 100, undefined, context);
	return entries.items.filter((entry) => entry.kind === GoalInput.kind).length;
}

it("starts from a slash goal, works past the old cap, and stays complete after restart", async () => {
	h.respond([
		setGoal(),
		...Array.from({ length: 6 }, (_, index) => text(`Step ${index + 1}; more work remains.`)),
		report("complete", "Verified all three items."),
		text("Done."),
	]);
	await askGoal();
	await idle();
	assert.equal(await inputs(), 6);
	assert.equal((await state())?.status, "complete");
	await h.restart(context);
	h.respond([text("Ordinary chat.")]);
	await h.ask("Hello.", context);
	await idle();
	assert.equal(await inputs(), 6);
	assert.equal((await state())?.status, "complete");
});

it("stops before spending a follow-up when the agent reports completion with evidence", async () => {
	h.respond([setGoal(), report("complete", "Counted three items in the list."), text("Finished.")]);
	await askGoal();
	await idle();
	assert.equal(await inputs(), 0);
	assert.equal((await state())?.status, "complete");
	assert.equal((await state())?.note, "Counted three items in the list.");
});

it("reports a blocker without following up and stays blocked until cleared", async () => {
	h.respond([setGoal(), report("blocked", "Missing input."), text("Blocked.")]);
	await askGoal();
	await idle();
	assert.equal((await state())?.status, "blocked");
	assert.equal(await inputs(), 0);
	h.respond([text("Unrelated response.")]);
	await h.ask("An unrelated question.", context);
	await idle();
	assert.equal((await state())?.status, "blocked");
	assert.equal(await inputs(), 0);
});

it(
	"clears an active goal when a slash command steers its current run, without continuing it",
	{ timeout: 15_000 },
	async () => {
		const entered = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		h.respond([
			setGoal(),
			async () => {
				entered.resolve();
				await release.promise;
				return getGoal();
			},
			clearGoal(),
			text("Goal cleared."),
		]);
		const running = askGoal();
		let command: Awaited<ReturnType<NonNullable<Awaited<ReturnType<typeof conversation>>>["submit"]>>;
		try {
			await entered.promise;
			assert.equal((await state())?.status, "active");
			const person = await owner(t, context);
			const found = await conversation();
			command = await found!.submit(
				{
					...inputDraft({ kind: "person", person: person.person, name: person.name }, "/goal clear", []),
					whenBusy: "steer",
				},
				context,
			);
		} finally {
			release.resolve();
		}
		await running;
		await command.wait(context);
		await idle();
		assert.equal(await state(), null);
		assert.equal(await inputs(), 0);
	},
);

const setGoal = (objective = "Make a list.") =>
	fauxAssistantMessage([fauxToolCall(SET_GOAL, { objective, checks: "Verify it has three items." })], {
		stopReason: "toolUse",
	});

it("attaches set_goal to the current chat run instead of queuing a duplicate first run", async () => {
	h.respond([setGoal(), text("One more step is needed."), report("complete", "Verified three items."), text("Done.")]);
	await h.ask("Set a goal to make a three-item list and verify it.", context);
	await idle();
	assert.equal(await inputs(), 1);
	assert.equal((await state())?.status, "complete");
});

it("allows completion in the same run as set_goal and never schedules a follow-up for it", async () => {
	h.respond([setGoal(), report("complete", "Verified three items."), text("Done.")]);
	await h.ask("Set a goal for making this list.", context);
	await idle();
	assert.equal(await inputs(), 0);
	assert.equal((await state())?.status, "complete");
});

it("rejects set_goal on a run with only plugin input", async () => {
	const open = await h.harness(context);
	const settings = (await h.host.registry(SessionSettings, context)).value;
	assert.ok(settings?.known);
	const conversation = await open.durable.conversation(conversationId(settings.main), context);
	h.respond([setGoal(), text("No goal started.")]);
	const submission = await conversation!.submit(
		inputDraft({ kind: "plugin", plugin: goal.name, name: "Fixture" }, "Set a goal.", []),
		context,
	);
	await submission.wait(context);
	await idle();
	assert.match(h.results().at(-1)!.text, /requires a person's input/);
	assert.equal(await state(), null);
});

it("does not let set_goal replace a blocked goal from a later person message", async () => {
	h.respond([setGoal(), report("blocked", "Missing input."), text("Blocked.")]);
	await h.ask("Set a goal for making this list.", context);
	await idle();
	const blocked = await state();
	assert.equal(blocked?.status, "blocked");
	h.respond([setGoal("Replace with a second goal."), text("Kept the original goal.")]);
	await h.ask("Set a different goal.", context);
	await idle();
	assert.match(h.results().at(-1)!.text, /Unfinished goal.*\/goal clear/);
	assert.deepEqual(await state(), blocked);
	h.respond([clearGoal(), text("Goal cleared.")]);
	await h.ask("/goal stop", context);
	await idle();
	assert.equal(await state(), null);
	h.respond([setGoal("Make a second list."), report("complete", "Verified the second list."), text("Done.")]);
	await h.ask("Set a new goal: make a second list.", context);
	await idle();
	assert.equal((await state())?.objective, "Make a second list.");
	assert.equal((await state())?.status, "complete");
});

it("stops a saved active v1 goal instead of expanding its previously authorized allowance", async () => {
	const Legacy = defineDoc<{
		goal: {
			id: string;
			objective: string;
			checks: string;
			note: string;
			status: "active";
			limit: number;
			remaining: number;
			step: number;
			submission: number;
			conversation: number;
		} | null;
	}>({
		kind: goal.id("state"),
		version: 1,
		scope: "session",
		initial: () => ({ goal: null }),
		checkpointWhen: () => true,
	});
	const open = await h.harness(context);
	await open.durable.commit(async (tx) => {
		(await tx.doc(Legacy)).goal = {
			id: "saved",
			objective: "Make a list.",
			checks: "Verify it has three items.",
			note: "",
			status: "active",
			limit: 4,
			remaining: 3,
			step: 1,
			conversation: 1,
			submission: 1,
		};
	}, context);
	await h.restart(context);
	const saved = await state();
	assert.equal(saved?.status, "stopped");
	assert.match(saved?.note ?? "", /Goal inactive.*\/goal clear/);
	assert.equal(saved?.checks, "Verify it has three items.");
	assert.equal(await inputs(), 0);
});

it("exposes goal details for a bare slash command without changing goal state", async () => {
	const get = getGoal();
	h.respond([get, text("No goal is set.")]);
	await h.ask("/goal", context);
	assert.match(h.results().at(-1)!.text, /"goal":\s*null/);
	assert.equal(await state(), null);
	h.respond([setGoal(), report("blocked", "Missing input."), text("Blocked.")]);
	await askGoal();
	await idle();
	const before = await state();
	h.respond([get, text("The goal is blocked.")]);
	await h.ask("/goal status", context);
	await idle();
	assert.match(h.results().at(-1)!.text, /Missing input\./);
	assert.deepEqual(await state(), before);
	assert.equal(await inputs(), 0);
});

it("refuses a clear tool call without the exact slash command", async () => {
	h.respond([setGoal(), report("blocked", "Missing input."), text("Blocked.")]);
	await askGoal();
	await idle();
	const before = await state();
	h.respond([clearGoal(), text("Kept the goal.")]);
	await h.ask("Explain what /goal clear would do.", context);
	await idle();
	assert.match(h.results().at(-1)!.text, /must send \/goal clear/);
	assert.deepEqual(await state(), before);
});
