import { AssistantEntry, defineFacet, epochOf, NO_TIME } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId, INPUT_ENTRY } from "@earendil-works/pi-roam/v1/harness";
import {
	admitBySessionAccess,
	type ConversationView,
	LiveDoc,
	type LiveState,
	ResetEntry,
} from "@earendil-works/pi-roam/v1/worker";
import { type OpenHarness, SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { AnswerTime } from "./contract.ts";

// A small, atomic view of the tail and run state. Avoid retaining long histories (including large tool results)
// for every stale row while the bar is mounted. A longer tail without evidence stays ambiguous.
const WINDOW = { min: 8, max: 8 };

export function answerTime(view: ConversationView) {
	const live = view.docs[LiveDoc.definition.kind] as Readonly<LiveState> | undefined;
	if (live?.run || live?.runFailure) return NO_TIME;
	for (let i = view.entries.length - 1; i >= 0; i--) {
		const entry = view.entries[i]!;
		if (entry.conversationId !== view.conversation.id || entry.kind === INPUT_ENTRY || ResetEntry.is(entry))
			return NO_TIME;
		if (!entry.model?.length) continue;
		const m = entry.model[0];
		if (
			!AssistantEntry.is(entry) ||
			entry.model.length !== 1 ||
			m?.role !== "assistant" ||
			m.stopReason !== "stop" ||
			m.content.some((p) => p.type === "toolCall") ||
			!Number.isSafeInteger(m.timestamp) ||
			m.timestamp <= 0
		)
			return NO_TIME;
		return epochOf(m.timestamp);
	}
	return NO_TIME;
}

function eligible(settings: SessionSettings | null | undefined, key: ConversationKey) {
	if (!settings?.known || settings.ended || key === settings.main) return false;
	const row = settings.conversations.get(key);
	return !!row?.name && !row.archived;
}

export default defineFacet((host) => {
	host.serve(
		AnswerTime,
		({ conversation }, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const settings = self.registry(SessionSettings);
			self.retryOn(harness);
			const view = self.follow<OpenHarness, ConversationView | null>(harness, async (open, observer, ctx) => {
				const id = conversationId(conversation);
				if (!eligible(settings.value, conversation) || !(await open.durable.conversation(id, ctx)))
					return { value: null, detach() {} };
				return open.durable.observeConversation(id, observer, ctx, WINDOW);
			});
			// Only the derived timestamp crosses the wire. Clear it during a new run, archive, or session end.
			const at = self.derive([view, settings], ([value, current]) =>
				value && eligible(current, conversation) ? answerTime(value) : NO_TIME,
			);
			return { at: () => at };
		},
		{ admit: admitBySessionAccess(AnswerTime) },
	);
});
