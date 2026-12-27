import { contribute, defineFacet, idOf, invalid, type PersonId } from "@earendil-works/pi-roam/v1";
import { MessagesKind } from "@earendil-works/pi-roam/v1/agent-to-agent";
import { inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { type ConversationId, chord, defineExtension, LiveDoc, type Tx } from "@earendil-works/pi-roam/v1/worker";
import { defineTool, getThingWith, HarnessPlugins, HeldThings } from "@earendil-works/pi-roam/v1/worker/harness";
import { threadsPlugin } from "./plugin.ts";
import { SpawnArgs, ThreadCreation } from "./spawn.ts";

// Authenticate from placed inputs in this run. A quoted sender, another agent or a scheduled prompt is not a person.
export async function requester(tx: Tx, conversation: ConversationId): Promise<PersonId> {
	const run = (await tx.doc(LiveDoc, conversation)).run;
	let person: PersonId | undefined;
	for (const id of run?.inputs ?? []) {
		const submission = await tx.submission(id);
		if (submission?.type !== "input" || submission.status !== "placed") continue;
		const author = inputAuthor(await tx.entry(submission.entry));
		if (author?.kind !== "person" || (person !== undefined && person !== author.person))
			throw invalid("args", "Thread creation needs a request from one person.");
		person = author.person;
	}
	if (!person) throw invalid("args", "Only a person can request a new thread.");
	return person;
}
export default defineFacet((host) => {
	contribute(host, threadsPlugin.id("spawn"), (self) => {
		const held = self.registry(HeldThings);
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: threadsPlugin.id("thread-tools"),
				tools: [
					defineTool({
						name: "spawn_thread",
						scope: "main",
						direct: true,
						replay: "unsafe",
						parameters: SpawnArgs,
						description:
							"When a person asks to create a new thread or independent session, use this instead of requesting elevation. Defaults to the current workspace. Include only the context needed for the task; no history is copied. Shared threads receive the task by agent-to-agent messaging and may reply; private threads start independently. A warning means check the created thread, never create a duplicate.",
						execute: async (args, api, ctx) => {
							const person = await api.commit((tx) => requester(tx, api.conversationId), ctx);
							const created = await chord(
								async (root) => (await root.get(ThreadCreation, {})).create({ ...args, person }, root),
								ctx,
							);
							let warning = created.warning;
							const message = args.task;
							if (message !== undefined && !created.private && !warning) {
								try {
									await chord(async (root) => {
										const nearest = held.value?.things.get(MessagesKind.name)?.at(-1);
										const thing = nearest && idOf(MessagesKind, nearest);
										if (!thing) throw invalid("args", "No agent network here.");
										const broker = await getThingWith(MessagesKind, thing, "use", root);
										await broker.send({ session: created.session, message, call: String(api.taskId) }, root);
									}, ctx);
								} catch {
									warning =
										"Thread created but agent-to-agent delivery is unconfirmed. Check its inbox and messaging permissions. Do not spawn again.";
								}
							}
							return {
								output: [
									{
										type: "text",
										text: JSON.stringify({
											...created,
											warning,
											delivery: warning
												? "unconfirmed"
												: message === undefined
													? "empty"
													: created.private
														? "private"
														: "agent-to-agent",
										}),
									},
								],
							};
						},
					}),
				],
			}),
		]);
	});
});
