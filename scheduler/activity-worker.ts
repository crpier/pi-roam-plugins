import { LiveDoc } from "@earendil-works/pi-roam/v1/worker";
import { large } from "./idle.ts";
import { allow, constant, deny, type FacetHost, type PiRoamPrincipal, until } from "@earendil-works/pi-roam/v1";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import { SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { Activity } from "./activity.ts";
import { schedulerPlugin } from "./plugin.ts";

export function serveActivity(host: FacetHost<PiRoamPrincipal>) {
	host.serve(
		Activity,
		(_params, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const settings = self.registry(SessionSettings);
			return {
				compact: async ({ answer }, ctx) => {
					const known = await until(settings, (value) => value !== undefined, ctx);
					if (!known?.known || known.ended) return false;
					const open = await until(harness, (value) => value !== undefined, ctx);
					if (!open || open.closing) return false;
					await open.ready(ctx);
					const id = conversationId(known.main);
					const conversation = await open.durable.conversation(id, ctx);
					if (!conversation) return false;
					const latest = (await conversation.entries({}, 1, undefined, ctx)).items[0];
					const message = latest?.model?.[0];
					if (latest?.id !== answer || message?.role !== "assistant" || !large(message.usage)) return false;
					const live = await open.durable.snapshot(LiveDoc, id, ctx);
					if (!live || live.run || live.compactions?.length || open.closing) return false;
					await conversation.compact(undefined, ctx);
					return true;
				},
				status: async ({ requestId }, ctx) => {
					const known = await until(settings, (value) => value !== undefined, ctx);
					if (!known?.known || known.ended) return "done" as const;
					const open = await until(harness, (value) => value !== undefined, ctx);
					if (!open || open.closing) return "done" as const;
					const id = conversationId(known.main);
					const conversation = await open.durable.conversation(id, ctx);
					if (!conversation) return "done" as const;
					// SessionControl.send namespaces request IDs by author before handing them to Durable.
					const key = `inputs:plugin:${schedulerPlugin.name}:${requestId}`;
					return conversation.commit(async (tx) => {
						const item = await tx.submissionByRequest(id, key);
						if (item?.status === "queued") return "queued" as const;
						return item?.status === "placed" ? ("running" as const) : ("done" as const);
					}, ctx);
				},
			};
		},
		{
			admit: (_, principal) =>
				constant(principal.kind === "server" ? allow({}) : deny("Scheduler activity is server-only")),
		},
	);
}
