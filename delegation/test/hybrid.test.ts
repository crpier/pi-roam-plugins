import assert from "node:assert/strict";
import { it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as ctx,
	idOf,
	NO_TIME,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	until,
	uuidv7,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { makeThing, makeWorkspace, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { SubagentToolsKind } from "@earendil-works/pi-roam/v1/subagents";
import {
	callAnswer,
	ids,
	owner,
	ROOT_CONVERSATION,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	testServer,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { groupOf } from "../../subagent-status/agents.ts";
import { AnswerTime } from "../../subagent-status/contract.ts";
import { DelegationKind } from "../contract.ts";

// AgentConversation.entries deliberately returns unknown[]; inspect only harness and model fields.
type Entry = {
	kind: string;
	data?: unknown;
	model?: {
		role: string;
		stopReason?: string;
		timestamp: number;
		content: { text?: string }[];
	}[];
};
async function eventually<T>(read: () => Promise<T>, ready: (value: T) => boolean) {
	let value = await read();
	for (let i = 0; i < 200 && !ready(value); i++) {
		await delay(30);
		value = await read();
	}
	assert.ok(ready(value), JSON.stringify(value).slice(-1800));
	return value;
}

it("runs nested agents under native controls and recovers both answer times after worker restart", async (t) => {
	// A real worker includes pi.sessions' reporter, unlike the testHarness settings fixture.
	const plugins = ["../", "../../subagent-status/", "../../turn-stats/"].map((path) =>
		fileURLToPath(new URL(path, import.meta.url)),
	);
	const server = await testServer({ plugins: [...plugins, TEST_MODEL_PROVIDER], idleMs: 60000 }, ctx);
	t.after(() => server.close(ctx));
	const { host } = server;
	const by = await owner(server, ctx);
	const store = await thingsStore(host, ctx);
	const asOwner = <T>(fn: (root: Ctx<PiRoamPrincipal>) => Promise<T>) => host.root(fn, ctx, { principal: by });
	// The official faux model indexes its script independently per conversation. Main and Lead
	// delegate; Worker tries the very same call but must not be offered the tool.
	// Probe all operational names, with config as a positive control for the loaded native plugin.
	const probe = `const names=['spawn','send','answer','update','stop','list','config'];
 return 'available=' + names.filter(name=>('pi__subagents__tools__'+name) in tools).join(',') + ';'`;
	const provider = await testModelProvider(
		server,
		{
			workspace: store.pi,
			by,
			script: [
				callAnswer("crpier_delegate", {
					task: "Review a synthetic sample",
					wait: true,
				}),
				"Review complete",
				callAnswer("codemode", { code: probe }),
				"Checked switches",
				callAnswer("crpier_delegate_list", {}),
				"Read tree",
				// A finite tail keeps the Worker busy for the archive control, even with the faux provider.
				...Array(20).fill(callAnswer("codemode", { code: "return 1" })),
				"End",
			],
		},
		ctx,
	);
	const things = await host.get(Things, {}, ctx);
	const maker = { kind: "person", person: by.person } as const;
	async function fixture(name: string, native = false) {
		const made = await makeWorkspace(
			things,
			SessionWorkspace,
			{
				workspace: store.pi,
				name,
				by: maker,
				input: { model: { provider, model: ids.model("faux-1"), thinking: "off" } },
			},
			ctx,
		);
		const session = sessionOf(made.workspace);
		await makeThing(
			things,
			SubagentToolsKind,
			{ workspace: session, by: maker, name: "Native tools", input: { enabled: native } },
			ctx,
		);
		const place = (await store.placesIn(session, ctx)).find((row) => row.kind === AgentKind.name);
		assert.ok(place);
		const thing = idOf(AgentKind, place);
		assert.ok(thing);
		const agent = (root: Ctx<PiRoamPrincipal>) => root.get(AgentKind.contract, { workspace: session, thing });
		const rows = (archived = false) =>
			asOwner(async (root) => {
				const ref = await agent(root);
				return (await until(archived ? ref.archivedSubagents : ref.subagents, () => true, root)).rows;
			});
		const submit = (conversation: ConversationKey) =>
			asOwner(async (root) => {
				const ref = await root.get(AgentConversation, { session, conversation });
				await withTicks(ref, "send")!.submit(
					{ parts: ["Continue"], requestId: uuidv7(), whenBusy: "followUp" },
					root,
				);
			});
		const entries = (conversation: ConversationKey) =>
			asOwner(async (root) => {
				const ref = await root.get(AgentConversation, { session, conversation });
				return (await withTicks(ref, "read")!.entries({ order: "ascending", limit: 100 }, root)).items as Entry[];
			});
		const completed = (conversation: ConversationKey, count: number) =>
			eventually(
				() => entries(conversation),
				(items) =>
					items.filter((e) => e.model?.[0]?.stopReason === "stop").length === count &&
					items.at(-1)?.kind === "crpier.turnstats.summary",
			);
		return { session, agent, rows, submit, completed, entries };
	}
	function result(items: Entry[]) {
		const tool = items.map((e) => e.model?.[0]).findLast((m) => m?.role === "toolResult");
		assert.ok(tool);
		return tool.content.map((part) => part.text).join("");
	}
	// Even with native operations switched off, replacement spawning must require explicit opt-in.
	const denied = await fixture("Default policy");
	await denied.submit(ROOT_CONVERSATION);
	assert.match(result(await denied.completed(ROOT_CONVERSATION, 1)), /Tool crpier_delegate is not available/);
	assert.deepEqual(await denied.rows(), []);

	const optIn = (workspace: SessionId) =>
		makeThing(things, DelegationKind, { workspace, by: maker, name: "Delegation", input: { enabled: true } }, ctx);
	const conflict = await fixture("Two spawn providers", true);
	await optIn(conflict.session);
	await conflict.submit(ROOT_CONVERSATION);
	assert.match(result(await conflict.completed(ROOT_CONVERSATION, 1)), /Switch off native Subagents tools first/);
	assert.deepEqual(await conflict.rows(), []);

	const { session, agent, rows, submit, completed, entries } = await fixture("Hybrid");
	await optIn(session);
	await submit(ROOT_CONVERSATION);
	const main = await completed(ROOT_CONVERSATION, 1);
	const initial = await rows();
	assert.deepEqual(initial.map((row) => row.name).sort(), ["Lead", "Worker"], JSON.stringify(main).slice(-1500));
	const lead = initial.find((row) => row.name === "Lead")!.conversation;
	const worker = initial.find((row) => row.name === "Worker")!.conversation;
	const answered = (name: string, conversation: ConversationKey) => ({
		name,
		conversation,
		state: "answered",
		text: "Review complete",
	});
	assert.deepEqual(JSON.parse(result(main)), answered("Lead", lead));
	const expected = new Map<ConversationKey, number>();
	for (const [key, parent] of [
		[lead, ROOT_CONVERSATION],
		[worker, lead],
	] as const) {
		const items = await completed(key, 1);
		const author = items.map(inputAuthor).find(Boolean);
		assert.ok(author?.kind === "conversation");
		assert.equal(author.conversation, parent);
		if (key === lead) assert.deepEqual(JSON.parse(result(items)), answered("Worker", worker));
		else assert.match(result(items), /Tool crpier_delegate is not available/);
		const at = items.at(-2)?.model?.[0]?.timestamp;
		assert.ok(at && at > 0);
		expected.set(key, at);
	}
	await submit(ROOT_CONVERSATION);
	const checked = result(await completed(ROOT_CONVERSATION, 2));
	assert.match(checked, /available=config;/);
	await eventually(
		() => rows(),
		(list) => list.length === 2 && list.every((row) => row.run.kind === "idle" && row.lastActivityAt > 0),
	);
	// Reattach the stock reporter to a settled session with a display-only entry at each tail.
	const runtime = (await host.registry(ServerRuntime, ctx)).value;
	const old = runtime.currentWorker(session);
	assert.ok(old);
	const runner = await runtime.runner(ctx);
	assert.ok(runner);
	await runner.stop(session);
	await entries(worker);
	assert.notEqual(runtime.currentWorker(session), old);
	const after = await eventually(
		() => rows(),
		(list) => list.length === 2 && list.every((row) => row.run.kind === "idle" && row.lastActivityAt === NO_TIME),
	);
	const recovered = (conversation: ConversationKey) =>
		asOwner(async (root) => withTicks(await root.get(AnswerTime, { session, conversation }), "read")!.at.value);
	for (const row of after) {
		const at = await recovered(row.conversation);
		assert.equal(at, expected.get(row.conversation));
		assert.equal(groupOf(row), "running");
		assert.equal(groupOf({ ...row, lastActivityAt: at }), "done");
	}
	// The engine's persisted tree must refer to the same conversations as the native registry.
	await submit(ROOT_CONVERSATION);
	const tree = JSON.parse(result(await completed(ROOT_CONVERSATION, 3)));
	assert.deepEqual(
		tree.agents.map((row: { parent: string; conversation: string; depth: number; status: string }) => [
			row.parent,
			row.conversation,
			row.depth,
			row.status,
		]),
		[
			[ROOT_CONVERSATION, lead, 1, "answered"],
			[lead, worker, 2, "answered"],
		],
	);

	// The native list archives by AgentKind; pi.subagents still stops an active conversation
	// even though its operational tools are disabled and its own spawn did not create this child.
	const archive = (archived: boolean) =>
		asOwner(async (root) =>
			withTicks(await agent(root), "archive")!.archiveAgent({ conversation: worker, archived }, root),
		);
	await submit(worker);
	const followUp = await completed(worker, 2);
	assert.match(JSON.stringify(followUp.at(-2)?.model), /Checked switches/);
	await submit(worker);
	const restricted = await completed(worker, 3);
	assert.match(result(restricted), /Tool crpier_delegate_list is not available/);
	await submit(worker);
	await eventually(
		() => rows(),
		(list) => list.some((row) => row.conversation === worker && row.run.kind === "busy"),
	);
	await archive(true);
	assert.deepEqual(
		(await rows()).map((row) => row.conversation),
		[lead],
	);
	const archived = await eventually(
		() => rows(true),
		(list) => list.some((row) => row.conversation === worker && row.run.kind === "stopped"),
	);
	assert.deepEqual(
		archived.map((row) => row.conversation),
		[worker],
	);
	assert.equal(await recovered(worker), NO_TIME);
	await archive(false);
	assert.deepEqual((await rows()).map((row) => row.conversation).sort(), [lead, worker].sort());
	assert.deepEqual(await rows(true), []);
	assert.deepEqual(server.errors, []);
});
