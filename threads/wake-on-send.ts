import { MyMarks, type PersonId, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation, type ChatData, ChatEntry, ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import { type ConversationView, useAction, useHeld, useMe } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef } from "react";
import { giveBack } from "./filing.ts";

type Entry = { kind: string; data?: unknown; model?: readonly { timestamp?: number }[] };

type Queued = { id: number; entry?: Entry };

function fromPerson(entry: Entry | undefined, person: PersonId) {
	const author = inputAuthor(entry);
	return author?.kind === "person" && author.person === person;
}

// Queued follow-ups have no message timestamp until committed. Ignore the initial queue.
export function sentSince(
	entries: readonly Entry[],
	person: PersonId,
	at: number,
	queue: readonly Queued[],
	initial: ReadonlySet<number>,
): boolean {
	if (queue.some(({ id, entry }) => !initial.has(id) && fromPerson(entry, person))) return true;
	return entries.some((entry) => {
		if (entry.kind === ChatEntry.kind) {
			const chat = entry.data as ChatData;
			return chat.author.person === person && chat.sentAt > at;
		}
		return fromPerson(entry, person) && entry.model?.some((message) => (message.timestamp ?? 0) > at);
	});
}

// A row's touchedAt includes answers and automated inputs. Only follow the open snoozed session.
export function WakeOnSend({ id, main, at }: { id: WorkspaceId; main: unknown; at: number }) {
	const me = useMe();
	const conversation = typeof main === "string" ? (main as ConversationKey) : ROOT_MAIN;
	const feed = useHeld(AgentConversation, { session: sessionOf(id), conversation }, ["view"] as const);
	const view = feed.kind === "ready" ? (feed.held.data.view as ConversationView | null) : undefined;
	const hold = useHeld(MyMarks, {}, [] as const);
	const marks = hold.kind === "ready" ? hold.held.plain : undefined;
	const { overlap } = useAction(marks);
	const initial = useRef<Set<number> | undefined>(undefined);
	const asked = useRef(false);
	useEffect(() => {
		if (asked.current || !marks || !view || me?.kind !== "person") return;
		const inbox = view.docs["pi.inbox"] as unknown as { items: Queued[] } | undefined;
		const queue = inbox?.items ?? [];
		initial.current ??= new Set(queue.map((item) => item.id));
		if (!sentSince(view.entries, me.person, at, queue, initial.current)) return;
		asked.current = true;
		void overlap((ctx) => giveBack((args, each) => marks.set(args, each), id, Date.now(), ctx));
	}, [at, id, marks, me, overlap, view]);
	return null;
}
