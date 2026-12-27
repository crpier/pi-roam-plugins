import {
	arr,
	bool,
	contribute,
	defineFacet,
	idOf,
	int,
	invalid,
	obj,
	oneOf,
	opt,
	str,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { SubagentToolsKind } from "@earendil-works/pi-roam/v1/subagents";
import { chord, defineExtension } from "@earendil-works/pi-roam/v1/worker";
import {
	againWhen,
	answered,
	defineTool,
	getThingWith,
	HarnessPlugins,
	HeldThings,
	SessionHarness,
	SessionSettings,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { DelegationKind } from "./contract.ts";
import { cascade, jobs, Owner, Tree } from "./jobs.ts";
import { delegationPlugin as p } from "./plugin.ts";
import { LIST, plan, STOP, subtree, TOOL } from "./policy.ts";
export { TOOL, Tree };
const name = str({ min: 1, max: 100 });
export default defineFacet((host) => {
	contribute(host, p.id("delegation"), (self) => {
		const harness = self.registry(SessionHarness),
			settings = self.registry(SessionSettings),
			held = self.registry(HeldThings);
		const Job = jobs(settings, harness);
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: p.id("runtime"),
				tasks: [Owner, Job],
			}),
		]);
		thingHarness(self, DelegationKind, (things) => {
			const nearestPolicy = things.at(-1);
			const policy = nearestPolicy && withTicks(nearestPolicy.ref, "use");
			if (!policy) return {};
			const again = againWhen([policy.config], (value) => value.enabled);
			if (!policy.config.value.enabled) return { again };
			return {
				again,
				tools: [
					defineTool({
						name: TOOL,
						structuredOutputSchema: obj({
							name,
							conversation: str(),
							queued: opt(bool()),
							state: opt(str()),
							text: opt(str()),
						}),
						direct: true,
						replay: "safe",
						description:
							"Delegate a self-contained task to an independent child. Async by default; its final report resumes you. Do not poll. wait:true returns the answer instead. Lead can delegate; worker and read-only reviewer cannot. tools and maxDepth only narrow grants. Native Subagents must be switched off.",
						parameters: obj({
							task: str({ min: 1, max: 32000 }),
							name: opt(name),
							profile: opt(oneOf("lead", "worker", "reviewer")),
							tools: opt(arr(str())),
							maxDepth: opt(int({ min: 1, max: 8 })),
							wait: opt(bool()),
						}),
						execute: async (args, api, ctx) => {
							const s = settings.value;
							if (!s?.known || s.ended || !args.task.trim())
								throw invalid("args", "Need an active session and task");
							const current = held.value?.things.get(DelegationKind.name)?.at(-1);
							if (
								!current ||
								current.thing !== nearestPolicy.thing ||
								nearestPolicy.ref.state.value.kind !== "live" ||
								!withTicks(nearestPolicy.ref, "use") ||
								!policy.config.value.enabled
							)
								throw invalid("args", "Delegation policy no longer permits spawning");
							const nearest = held.value?.things.get(SubagentToolsKind.name)?.at(-1);
							const id = nearest && idOf(SubagentToolsKind, nearest);
							if (
								!id ||
								(await chord(
									async (root) => (await getThingWith(SubagentToolsKind, id, "use", root)).enabled.value,
									ctx,
								))
							)
								throw invalid("args", "Switch off native Subagents tools first.");
							const parent = conversationKey(api.conversationId);
							const offered = (await api.agent(ctx)).tools.map((t) => t.name);
							const taken = Array.from(s.conversations.values()).flatMap((c) => (c.name ? [c.name] : []));
							const row = await api.commit(async (tx) => {
								const { edges } = await tx.doc(Tree);
								const call = String(api.taskId);
								const existing = edges.find((e) => e.call === call);
								if (existing) return { ...existing };
								const spec = plan(edges, parent, s.main, offered, taken, args, policy.config.value.maxDepth);
								const anchor = await tx.createTask(Owner, null, {
									ownership: { kind: "conversation" },
									conversationId: api.conversationId,
									background: true,
								});
								const ownership = { ownership: { kind: "task", taskId: anchor } } as const;
								const child = conversationKey((await tx.createConversation(ownership)).id);
								const sender = parent === s.main ? "main" : s.conversations.get(parent)!.name!;
								const job = await tx.createTask(Job, { child, parent, task: args.task, sender }, ownership);
								const row = {
									...spec,
									parent,
									child,
									call,
									job,
									wait: args.wait ?? false,
									status: "starting" as const,
								};
								edges.push(row);
								return row;
							}, ctx);
							const identity = { name: row.name, conversation: row.child };
							if (!row.wait) return answered({ ...identity, queued: true });
							const { outcome } = (await api.waitForTask(row.job, ctx)).state;
							if (outcome.status !== "completed") throw invalid("args", `Job ended: ${outcome.status}`);
							return answered({ ...identity, ...outcome.result });
						},
					}),
					defineTool({
						name: LIST,
						structuredOutputSchema: obj({
							agents: arr(
								obj({
									parent: str(),
									conversation: str(),
									name,
									depth: int(),
									profile: str(),
									status: str(),
									summary: opt(str()),
								}),
							),
						}),
						direct: true,
						replay: "safe",
						description: "List your delegated subtree and recent outcome summaries.",
						parameters: obj({}),
						execute: async (_, api, ctx) =>
							answered({
								agents: await api.commit(
									async (tx) =>
										subtree((await tx.doc(Tree)).edges, conversationKey(api.conversationId))
											.filter((e) => e.child !== conversationKey(api.conversationId))
											.map(({ parent, child, name, depth, profile, status, summary }) => ({
												parent,
												conversation: child,
												name,
												depth,
												profile,
												status,
												...(summary ? { summary } : {}),
											})),
									ctx,
								),
							}),
					}),
					defineTool({
						name: STOP,
						structuredOutputSchema: obj({ stopping: arr(str()) }),
						direct: true,
						replay: "safe",
						description: "Request cancellation of a named child and all its descendants.",
						parameters: obj({ name }),
						execute: async ({ name }, api, ctx) =>
							answered({
								stopping: await api.commit(async (tx) => {
									const { edges } = await tx.doc(Tree);
									const parent = conversationKey(api.conversationId);
									const target = subtree(edges, parent).find((e) => e.child !== parent && e.name === name);
									if (!target) throw invalid("args", "Not a descendant");
									return cascade(tx, subtree(edges, target.child));
								}, ctx),
							}),
					}),
				],
			};
		});
	});
});
