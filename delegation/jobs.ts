import { AssistantEntry, obj, type RegistryValue, until, withTicks } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId, inputDraft } from "@earendil-works/pi-roam/v1/harness";
import {
	chord,
	defineDoc,
	defineSignal,
	defineTask,
	SubmissionSettled,
	type Tx,
} from "@earendil-works/pi-roam/v1/worker";
import type { KnownSettings, OpenHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { delegationPlugin as p } from "./plugin.ts";
import { active, type Edge, type Outcome, profiles, subtree } from "./policy.ts";
export const Tree = defineDoc<{ edges: Edge[] }>({
	kind: p.id("jobs"),
	version: 1,
	scope: "session",
	initial: () => ({ edges: [] }),
	checkpointWhen: () => true,
});
export const Owner = defineTask<null, { phase: "create" }, null>({
	name: p.id("owner"),
	version: 1,
	initial: () => ({ phase: "create" }),
	phases: {
		create: (_, run, ctx) =>
			run.commit(() => ({ status: "terminal", outcome: { status: "completed", result: null } }), ctx),
	},
	abort: (_, run, ctx) => run.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), ctx),
});
const Cancel = defineSignal({ name: p.id("cancel"), version: 1, schema: obj({}) });
export async function cascade(tx: Tx, rows: Edge[]) {
	const stopped: string[] = [];
	for (const row of rows.filter(active).reverse()) {
		if (row.status !== "stopping") {
			row.status = "stopping";
			await tx.signal(row.job, Cancel, "cancel", {});
		}
		stopped.push(row.name);
	}
	return stopped;
}
type Input = { child: ConversationKey; parent: ConversationKey; task: string; sender: string };
type Phase = { phase: "register" } | { phase: "settle"; key: string } | { phase: "end"; result: Outcome };
const sleep = (key: string) => ({
	status: "sleeping" as const,
	signals: [SubmissionSettled.key(key), Cancel.key("cancel")],
	checkpoint: { phase: "settle" as const, key },
});
const stopped: Outcome = { state: "stopped", text: "Delegated task stopped." };
const end = (result: Outcome) => ({ status: "running" as const, checkpoint: { phase: "end" as const, result } });
const rowOf = (edges: Edge[], child: ConversationKey) => edges.find((e) => e.child === child)!;
export function jobs(
	settings: RegistryValue<SessionSettings | null | undefined>,
	harness: RegistryValue<OpenHarness | undefined>,
) {
	return defineTask<Input, Phase, Outcome>({
		name: p.id("job"),
		version: 1,
		initial: () => ({ phase: "register" }),
		phases: {
			register: async ({ input }, run, ctx) => {
				const { child, parent, sender } = input;
				const open = (await until(harness, (v) => !!v, ctx))!;
				const s = (await until(settings, (v) => !!v?.known, ctx)) as KnownSettings;
				const row = rowOf((await run.snapshot(Tree, ctx))!.edges, child);
				if (row.status === "stopping" || s.conversations.get(parent)?.archived)
					return run.commit(() => end(stopped), ctx);
				const agent = open.objects && withTicks(open.objects.agent, "spawn");
				// A restart between the registry write and the Durable commit resumes the same conversation, not a second spawn.
				if (!s.conversations.get(child)?.name) {
					try {
						if (!agent) throw new Error("No Spawn permission");
						await chord((c) => agent.addAgent({ conversation: child, name: row.name, tools: row.tools }, c), ctx);
					} catch (error) {
						run.signal.throwIfAborted();
						if (settings.value?.known !== true || settings.value.conversations.get(child)?.name !== row.name)
							return run.commit(
								() => end({ state: "failed", text: `Registration failed: ${String(error)}` }),
								ctx,
							);
					}
				}
				const applied = (await until(
					settings,
					(v) => !!v?.known && !!v.conversations.get(child)?.name,
					ctx,
				)) as KnownSettings;
				await open.ready(ctx);
				const own = applied.conversations.get(child)!;
				if (own.archived || own.name !== row.name || !own.tools || own.tools.some((t) => !row.tools.includes(t)))
					return run.commit(() => end(stopped), ctx);
				const destination = (await run.conversation(conversationId(child), ctx))!;
				const text = `${profiles[row.profile].instructions}\nYour final answer goes to ${sender}, your immediate parent, automatically. Do not call native subagent messaging tools.\n\n${input.task}`;
				await run.commit(async (tx) => {
					const edge = rowOf((await tx.doc(Tree)).edges, child);
					if (edge.status === "stopping") return end(stopped);
					await destination.admit(tx, {
						...inputDraft(
							{
								kind: "conversation",
								conversation: parent,
								name: sender,
								...(parent === s.main ? { main: true } : {}),
							},
							text,
							[],
						),
						requestId: `delegate:${child}`,
						notify: { taskId: run.taskId, key: "first" },
						onAbort: "withdraw" as const,
					});
					edge.status = "running";
					return sleep("first");
				}, ctx);
			},
			settle: async ({ input, state }, run, ctx) => {
				const { key } = state.checkpoint;
				const signal = await run.readSignal(SubmissionSettled, key, ctx);
				const settled = signal?.kind === "value" ? signal.value : undefined;
				await run.commit(async (tx) => {
					const { edges } = await tx.doc(Tree);
					const edge = rowOf(edges, input.child);
					if (edge.status === "stopping") return end(stopped);
					if (settled?.type !== "input" || settled.status !== "done")
						return end(
							settled?.status === "unanswered" && settled.reason === "aborted"
								? stopped
								: {
										state: "failed",
										text: `Delegated run failed: ${settled?.status === "unanswered" ? settled.reason : "no settlement"}`,
									},
						);
					// An early progress response must not finish the job. Each asynchronous report notifies this job
					// when its parent's new turn settles. Join the last delivery, including reports merged into a busy turn.
					const pending = edges.find((e) => e.parent === input.child && !e.wait && active(e));
					if (pending) return sleep(`report:${pending.child}`);
					if (edge.latest && edge.latest !== key) return sleep(edge.latest);
					const message = (await tx.entry(AssistantEntry, settled.answer))?.model?.[0];
					const text =
						message?.role === "assistant"
							? message.content.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("")
							: "";
					return end({ state: "answered", text: text || "No final text." });
				}, ctx);
			},
			end: async ({ input, state }, run, ctx) => {
				const { child, parent } = input;
				const s = (await until(settings, (v) => !!v?.known, ctx)) as KnownSettings;
				const target = (await run.conversation(conversationId(parent), ctx))!;
				const before = rowOf((await run.snapshot(Tree, ctx))!.edges, child);
				if (before.status === "stopping") await (await run.conversation(conversationId(child), ctx))!.abort(ctx);
				await run.commit(async (tx) => {
					const { edges } = await tx.doc(Tree);
					const row = rowOf(edges, child);
					const result = row.status === "stopping" ? stopped : state.checkpoint.result;
					row.status = result.state;
					row.summary = result.text.slice(0, 512);
					if (result.state !== "answered") await cascade(tx, subtree(edges, child));
					const upstream = edges.find((e) => e.child === parent);
					if (!row.wait && (!upstream || upstream.status === "running")) {
						const key = `report:${child}`;
						const draft = inputDraft(
							{ kind: "subagent", conversation: child, name: row.name, outcome: result.state },
							result.text,
							[],
						);
						if (s.conversations.get(parent)?.archived) {
							await target.admit(tx, {
								type: "write",
								entry: {
									...draft.entry,
									model: [{ role: "user", content: draft.content, timestamp: run.now() }],
								},
							});
							if (upstream) await cascade(tx, [upstream]);
						} else {
							if (upstream) upstream.latest = key;
							await target.admit(tx, {
								...draft,
								whenBusy: "steer",
								requestId: key,
								...(upstream ? { notify: { taskId: upstream.job, key } } : {}),
							});
						}
					}
					return { status: "terminal", outcome: { status: "completed", result } };
				}, ctx);
			},
		},
		abort: (_, run, ctx) => run.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), ctx),
	});
}
