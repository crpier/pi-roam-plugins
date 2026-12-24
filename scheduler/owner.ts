import { invalid, type PersonId } from "@earendil-works/pi-roam/v1";
import { inputAuthor, saidParts } from "@earendil-works/pi-roam/v1/harness";
import { type ConversationId, LiveDoc, type Tx } from "@earendil-works/pi-roam/v1/worker";
import { schedulerPlugin } from "./plugin.ts";

/** Trust only placed inputs in this run, never a tool argument or a quoted sender block. */
export async function initiatingPerson(tx: Tx, conversation: ConversationId): Promise<PersonId> {
	const live = (await tx.doc(LiveDoc, conversation)).run;
	const owners = new Set<PersonId>();
	for (const id of live?.inputs ?? []) {
		const submission = await tx.submission(id);
		if (submission?.type !== "input" || submission.status !== "placed") continue;
		const entry = await tx.entry(submission.entry);
		const author = inputAuthor(entry);
		if (author?.kind === "person") owners.add(author.person);
		else if (author?.kind === "plugin" && author.plugin === schedulerPlugin.name) {
			const message = entry?.model?.[0];
			if (message?.role !== "user") throw invalid("args", "Missing scheduled message.");
			const first = typeof message.content === "string" ? message.content : saidParts(message.content, entry)[0];
			const text = typeof first === "string" ? first : first?.type === "text" ? first.text : "";
			const owner = /^owner: (\S+)\r?\n/.exec(text)?.[1];
			if (!owner) throw invalid("args", "Missing schedule owner.");
			owners.add(owner as PersonId);
		}
	}
	const [owner] = owners;
	if (!owner || owners.size !== 1) throw invalid("args", "Scheduler tools require one unambiguous person in this run.");
	return owner;
}
