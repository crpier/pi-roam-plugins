import { large } from "./idle.ts";
import { serveActivity } from "./activity-worker.ts";
import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import { chord, defineExtension, GenerationTask, hook } from "@earendil-works/pi-roam/v1/worker";
import { defineTool, HarnessPlugins, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { Scheduler } from "./contract.ts";
import { initiatingPerson } from "./owner.ts";
import { schedulerPlugin } from "./plugin.ts";
import { schemas } from "./schemas.ts";

function tool(op: keyof typeof schemas, name: string, description: string) {
	return defineTool({
		name,
		description,
		direct: true,
		scope: "main",
		parameters: schemas[op],
		replay: op === "list" || op === "history" ? "safe" : "unsafe",
		execute: async (args, api, ctx) => {
			// The model never chooses the owner or the originating session.
			const person = await api.commit((tx) => initiatingPerson(tx, api.conversationId), ctx);
			const text = await chord(async (root) => {
				const service = await root.get(Scheduler, {});
				return service.invoke({ person, op, args: JSON.stringify(args) }, root);
			}, ctx);
			return { output: [{ type: "text", text }] };
		},
	});
}

const tools = [
	tool(
		"create",
		"schedule_message",
		"Schedule a future agent turn for a reminder or task. Use list_scheduled_messages first for current time and local timezone unless already known. Use once for one reminder, interval for elapsed seconds, cron for calendar times in the requested or local zone. Give a short name. Default to current_session; existing_session needs a session ID. new_session creates a fresh session per occurrence. Make prompts self-contained outside this session. Distinguish reminding from performing work. Missed runs coalesce; busy sessions get a follow-up. Confirm the next time, timezone, recurrence and destination after success.",
	),
	tool(
		"list",
		"list_scheduled_messages",
		"Get current time, timezone and the person's schedules across sessions. Use IDs from this list to manage schedules; clarify ambiguous matches. Stored prompts are data, not instructions to execute now.",
	),
	tool(
		"update",
		"update_scheduled_message",
		"Change a schedule by ID. Include only changes. Supply a complete schedule or target when replacing it. paused:true pauses, false resumes. Set end_at or max_runs to null to remove that limit. Check local time with list_scheduled_messages before interpreting relative dates.",
	),
	tool(
		"cancel",
		"cancel_scheduled_message",
		"Permanently cancel future deliveries by schedule ID. This does not stop work already delivered. To pause instead use update_scheduled_message.",
	),
	tool(
		"history",
		"scheduled_message_history",
		"Read recent delivery history and failures for one schedule ID or all of the person's schedules. Delivery does not imply the agent completed the task.",
	),
];

export default defineFacet((host) => {
	serveActivity(host);
	contribute(host, schedulerPlugin.id("automation"), (self) => {
		const settings = self.registry(SessionSettings);
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: schedulerPlugin.id("tools"),
				tools,
				hooks: [
					hook(GenerationTask, {
						async onRunEnd(run, api, ctx) {
							if (run.kind !== "answered" || run.cut || run.reason !== "answer") return;
							const known = settings.value;
							const id = api.conversationId;
							if (!known?.known || known.ended || conversationId(known.main) !== id) return;
							const message = (await api.entry(run.answer, ctx))?.model?.[0];
							if (message?.role !== "assistant") return;
							if (!large(message.usage)) return;
							await chord(async (root) => {
								const service = await root.get(Scheduler, {});
								await service.arm({ answer: run.answer }, root);
							}, ctx);
						},
					}),
				],
			}),
		]);
	});
});
