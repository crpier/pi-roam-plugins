import assert from "node:assert/strict";
import { it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as ctx, ordered, sessionOf } from "@earendil-works/pi-roam/v1";
import { ListedProvider, type ProviderId, SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import {
	pageStandIns,
	type StandIn,
	type StandInValue,
	standInRows,
	standInValue,
} from "@earendil-works/pi-roam/v1/testing/page";
import { OpenConversationProvider } from "@earendil-works/pi-roam/v1/web/transcript";
import { waitFor } from "@testing-library/dom";
import { userEvent } from "@testing-library/user-event";
import { AnswerTime } from "../contract.ts";
import { SubagentsBarView } from "../subagents-bar.tsx";
import { agentOf, agentsStandIn, withSubagents } from "./agent-stand-in.ts";

it("corrects ten stale rows but leaves a new child and a busy child running", async () => {
	const workspace = ids.workspace("session"),
		session = sessionOf(workspace);
	const agents = agentsStandIn([session]);
	const lists = agents.lists(session);
	const rows = withSubagents(lists, 15);
	lists.report(
		rows.map((r) =>
			Number(r.conversation) === 16
				? { ...r, run: { kind: "busy" } }
				: Number(r.conversation) <= 12
					? { ...r, lastActivityAt: ids.epochMs(0) }
					: r,
		),
	);
	const probes = new Set<string>();
	const page = await pageStandIns(
		{
			tree: {
				workspace: ids.workspace("pi"),
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				children: [
					{
						workspace,
						kind: SessionWorkspace.name,
						name: "Session",
						things: [
							{ thing: agentOf(session), kind: AgentKind.name, name: "Agents", ticks: ["read", "archive"] },
						],
					},
				],
			},
			answers: ({ method }) => (method === "archiveAgent" ? null : undefined),
			serve: [
				...agents.standIns,
				sessionModels(),
				{
					session,
					serve: (host) =>
						host.serve(
							AnswerTime,
							({ conversation }) => {
								probes.add(conversation);
								return { at: () => constant(ids.epochMs(Number(conversation) === 12 ? 0 : 12345)) };
							},
							{ admit: () => constant(allow({ granted: ["read"] })) },
						),
				},
			],
		},
		ctx,
	);
	try {
		let opened = "";
		page.render(
			<OpenConversationProvider
				value={(key) => {
					opened = key;
				}}
			>
				<SubagentsBarView session={session} />
			</OpenConversationProvider>,
		);
		await waitFor(
			() => assert.equal(document.querySelector('[data-subagents-count="running"]')?.textContent, "2 running"),
			{ timeout: 3500 },
		);
		assert.equal(probes.size, 11);
		const user = userEvent.setup();
		await user.click(document.querySelector<HTMLElement>("[data-subagents-summary]")!);
		await waitFor(() =>
			assert.equal(document.querySelectorAll('[data-subagents-group="done"] [data-subagents-row]').length, 13),
		);
		assert.equal(document.querySelectorAll('[data-subagents-group="running"] [data-subagents-row]').length, 2);
		// A native report always wins, even while an earlier probe is still held.
		lists.report([
			{ ...rows[2]!, run: { kind: "failed", reason: "Synthetic failure" }, lastActivityAt: ids.epochMs(0) },
			{ ...rows[3]!, run: { kind: "busy" }, lastActivityAt: ids.epochMs(0) },
			{ ...rows[4]!, run: { kind: "stopped", reason: "aborted" }, lastActivityAt: ids.epochMs(0) },
		]);
		const group = (name: string) =>
			document.querySelector(`[data-subagents-row="${name}"]`)?.closest<HTMLElement>("[data-subagents-group]")
				?.dataset.subagentsGroup;
		await waitFor(() => assert.equal(group("agent-2"), "failed"));
		assert.equal(group("agent-3"), "running");
		assert.equal(group("agent-4"), "done");
		assert.equal(group("agent-1"), "done");
		const archiveCalls = () =>
			page.log.calls.filter((call) => call.method === "archiveAgent").map((call) => call.args);
		await user.click(document.querySelector<HTMLElement>('[data-subagents-archive="agent-1"]')!);
		await waitFor(() => assert.deepEqual(archiveCalls(), [{ conversation: "2", archived: true }]));
		lists.archive(rows[1]!.conversation);
		await user.click(document.querySelector<HTMLElement>("[data-subagents-archived-fold]")!);
		await waitFor(() => assert.ok(document.querySelector('[data-subagents-restore="agent-1"]')));
		await user.click(document.querySelector<HTMLElement>('[data-subagents-restore="agent-1"]')!);
		await waitFor(() => assert.deepEqual(archiveCalls().at(-1), { conversation: "2", archived: false }));
		lists.archive(rows[1]!.conversation, false);
		await waitFor(() => assert.equal(group("agent-1"), "done"));
		await user.click(document.querySelector<HTMLElement>("[data-subagents-archive-done]")!);
		await waitFor(() => assert.equal(archiveCalls().length, 13));
		assert.deepEqual(
			archiveCalls()
				.slice(2)
				.map((args) => Number((args as { conversation: string }).conversation))
				.sort((a, b) => a - b),
			[2, 5, 6, 7, 8, 9, 10, 11, 13, 14, 15],
		);
		await user.click(document.querySelector<HTMLElement>('[data-subagents-row="agent-1"] button')!);
		assert.equal(opened, "2");
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(ctx);
	}
});
// Session model stand-in adapted from Pi Roam's test/coding-stand-ins.tsx (LICENSE.upstream).
export function sessionModels(providers: StandInValue<ProviderId[]> = standInValue<ProviderId[]>([])): StandIn {
	const listed = standInRows("listed", ordered(ListedProvider, { key: ["provider"] }), []);
	return {
		serve: (host, calls) => {
			listed.serve(host);
			host.serve(
				SessionModels,
				(params, _principal, _admitted, self) => ({
					complete: constant(true),
					providers: providers.watch(self),
					listed: listed.list(self, "listed").value,
					definition: (args, ctx) =>
						calls.answer({ contract: SessionModels.name, params, method: "definition", args }, ctx),
					list: (args, ctx) => calls.answer({ contract: SessionModels.name, params, method: "list", args }, ctx),
					typed: (args, ctx) => calls.answer({ contract: SessionModels.name, params, method: "typed", args }, ctx),
				}),
				{ admit: () => constant(allow({})) },
			);
		},
	};
}
