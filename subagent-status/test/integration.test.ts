import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx, idOf, NO_TIME, until, withTicks } from "@earendil-works/pi-roam/v1";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import {
	builtInPlugin,
	ids,
	owner,
	person,
	TEST_MODEL_PROVIDER,
	testHarness,
	testServer,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { AnswerTime } from "../contract.ts";

it("recovers the built-in child answer timestamp after restart with Turn Stats", async () => {
	const plugins = ["../", "../../turn-stats/"].map((path) => fileURLToPath(new URL(path, import.meta.url)));
	const t = await testServer({ plugins: [...plugins, TEST_MODEL_PROVIDER] }, ctx);
	try {
		const principal = await owner(t, ctx);
		const h = await testHarness(
			t,
			{ plugins: [...plugins, builtInPlugin("subagents")], settings: "agent thing" },
			ctx,
		);
		try {
			const code = 'return await tools.pi__subagents__tools__spawn({name:"sample",task:"test",wait:true})';
			h.respond([
				fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
				fauxAssistantMessage("worker"),
				fauxAssistantMessage("done"),
			]);
			await h.ask("start", ctx);
			assert.match(h.results()[0]!.text, /worker/);
			await (await h.harness(ctx)).durable.waitForIdle(ctx);
			await h.restart(ctx);
			const open = await h.harness(ctx);
			const s = (await h.host.registry(SessionSettings, ctx)).value;
			assert.ok(s?.known);
			const key = [...s.conversations].find(([, row]) => row.name === "sample")?.[0];
			assert.ok(key);
			const id = conversationId(key);
			const entries = await (await open.durable.conversation(id, ctx))!.entries(
				{ order: "descending" },
				2,
				undefined,
				ctx,
			);
			assert.equal(entries.items[0]?.kind, "crpier.turnstats.summary");
			assert.equal(entries.items[1]?.kind, "pi.assistant");
			const expected = entries.items[1]!.model![0]!.timestamp;
			assert.ok(expected > 0);
			const outsider = await person(t, { name: "Unrelated" }, ctx);
			const read = (conversation: typeof key, as = principal) =>
				h.host.root(
					async (root) => {
						const ref = await root.get(AnswerTime, { session: h.session, conversation });
						return withTicks(ref, "read")?.at.value;
					},
					ctx,
					{ principal: as },
				);
			await assert.rejects(read(key, outsider), /denied|access|forbidden/i);
			assert.equal(await read(s.main), NO_TIME);
			assert.equal(await read(ids.conversation("98765")), NO_TIME);
			const store = await thingsStore(t.host, ctx);
			const place = (await store.placesIn(h.session, ctx)).find((row) => row.kind === AgentKind.name);
			assert.ok(place);
			const thing = idOf(AgentKind, place);
			assert.ok(thing);
			await h.host.root(
				async (root) => {
					const at = withTicks(await root.get(AnswerTime, { session: h.session, conversation: key }), "read")!.at;
					assert.equal(at.value, expected);
					for (const archived of [true, false]) {
						await t.host.root(
							async (server) => {
								const agent = await server.get(AgentKind.contract, { workspace: h.session, thing });
								await withTicks(agent, "archive")!.archiveAgent({ conversation: key, archived }, server);
							},
							ctx,
							{ principal },
						);
						await until(at, (value) => value === (archived ? NO_TIME : expected), root);
					}
					const send = 'return await tools.pi__subagents__tools__send({to:"sample",message:"more",wait:true})';
					h.respond([
						fauxAssistantMessage([fauxToolCall("codemode", { code: send })], { stopReason: "toolUse" }),
						fauxAssistantMessage("next answer"),
						fauxAssistantMessage("complete"),
					]);
					await h.ask("ask again", ctx);
					assert.match(h.results().at(-1)!.text, /next answer/);
					await open.durable.waitForIdle(ctx);
					await until(at, (value) => value > expected, root);
				},
				ctx,
				{ principal },
			);
			assert.deepEqual(h.errors, []);
		} finally {
			await h.close(ctx);
		}
	} finally {
		await t.close(ctx);
	}
});
