import {
	AssistantEntry,
	contribute,
	defineFacet,
	invalid,
	obj,
	str,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { chord, defineDoc, defineExtension, defineTask } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	HarnessPlugins,
	SessionHarness,
	SessionSettings,
} from "@earendil-works/pi-roam/v1/worker/harness";

import { delegationPlugin as p } from "./plugin.ts";
export const TOOL = "crpier_delegate";
export const Tree = defineDoc<{ edges: { parent: string; child: string; depth: number }[] }>({
	kind: p.id("tree"),
	version: 1,
	scope: "session",
	initial: () => ({ edges: [] }),
	checkpointWhen: () => true,
});
// A completed owner keeps each conversation independent of the calling tool's lifetime.
const Owner = defineTask<null, { phase: "create" }, null>({
	name: p.id("owner"),
	version: 1,
	initial: () => ({ phase: "create" }),
	phases: {
		create: (_, run, ctx) =>
			run.commit(() => ({ status: "terminal", outcome: { status: "completed", result: null } }), ctx),
	},
	abort: (_, run, ctx) => run.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), ctx),
});
export default defineFacet((host) => {
	contribute(host, p.id("delegation"), (self) => {
		const harness = self.registry(SessionHarness);
		const settings = self.registry(SessionSettings);
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: p.id("runtime"),
				tasks: [Owner],
				tools: [
					defineTool({
						name: TOOL,
						direct: true,
						description:
							"Delegate a single task to a fresh child and wait for its answer. One lead and one worker per session.",
						parameters: obj({ task: str() }),
						structuredOutputSchema: obj({ name: str(), text: str() }),
						replay: "unsafe",
						execute: async ({ task }, api, ctx) => {
							const open = harness.value,
								s = settings.value;
							if (!open?.objects || !s?.known || s.ended || !task.trim())
								throw invalid("args", "Need an active session and task");
							const agent = withTicks(open.objects.agent, "spawn");
							if (!agent) throw invalid("args", "No spawn permission");
							const parent = conversationKey(api.conversationId);
							const { key, depth, anchor } = await api.commit(async (tx) => {
								const { edges } = await tx.doc(Tree);
								const level = parent === s.main ? 0 : edges.find((e) => e.child === parent)?.depth;
								if (level === undefined || level >= 2) throw invalid("args", "Not a delegating parent");
								if (edges.length >= 2 || edges.some((e) => e.parent === parent))
									throw invalid("args", "Delegation quota reached");
								const anchor = await tx.createTask(Owner, null, {
									ownership: { kind: "conversation" },
									conversationId: api.conversationId,
									background: true,
								});
								const child = await tx.createConversation({ ownership: { kind: "task", taskId: anchor } });
								const key = conversationKey(child.id),
									depth = level + 1;
								edges.push({ parent, child: key, depth });
								return { key, depth, anchor };
							}, ctx);
							const name = depth === 1 ? "Lead" : "Worker";
							try {
								await chord(
									(c) => agent.addAgent({ conversation: key, name, tools: depth === 1 ? [TOOL] : [] }, c),
									ctx,
								);
							} catch (error) {
								await open.durable.abortTask(anchor, ctx);
								throw error;
							}
							await until(settings, (v) => v?.known === true && v.conversations.get(key)?.name === name, ctx);
							const id = await open.submit(
								key,
								{
									text: task,
									requestId: `delegate:${key}`,
									author: {
										kind: "conversation",
										conversation: parent,
										name: depth === 1 ? "main" : "Lead",
										...(depth === 1 ? { main: true } : {}),
									},
								},
								ctx,
							);
							const result = await (await open.durable.submission(id, ctx))!.wait(ctx);
							if (result.type !== "input" || result.status !== "done")
								throw invalid("args", `Child ended: ${result.status}`);
							const text = await api.commit(async (tx) => {
								const m = (await tx.entry(AssistantEntry, result.answer))?.model?.[0];
								return m?.role === "assistant"
									? m.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("")
									: "";
							}, ctx);
							return answered({ name, text });
						},
					}),
				],
			}),
		]);
	});
});
