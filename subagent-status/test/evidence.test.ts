import assert from "node:assert/strict";
import { it } from "node:test";
import { NO_TIME } from "@earendil-works/pi-roam/v1";
import { INPUT_ENTRY } from "@earendil-works/pi-roam/v1/harness";
import { type ConversationView, LiveDoc } from "@earendil-works/pi-roam/v1/worker";
import { answerTime } from "../worker.ts";

const answer = {
	role: "assistant",
	timestamp: 12345,
	stopReason: "stop",
	content: [{ type: "text", text: "synthetic" }],
};
const own = { conversationId: 2, kind: "pi.assistant", model: [answer] };
const summary = { conversationId: 2, kind: "crpier.turnstats.summary" };
function time(entries: unknown[], live = {}) {
	return answerTime({
		conversation: { id: 2 },
		entries,
		docs: { [LiveDoc.definition.kind]: live },
	} as unknown as ConversationView);
}
it("recovers only the newest own normal answer behind non-model entries", () => {
	assert.equal(time([own, summary, { ...summary, kind: "pi.sessions.chat" }]), answer.timestamp);
	assert.equal(time([]), NO_TIME);
	assert.equal(time([summary]), NO_TIME);
	assert.equal(time([{ ...own, conversationId: 1 }, summary]), NO_TIME);
	for (const kind of [INPUT_ENTRY, "pi.reset"]) assert.equal(time([own, { ...summary, kind }, summary]), NO_TIME);
	for (const change of [
		{ stopReason: "aborted" },
		{ stopReason: "error" },
		{ stopReason: "length" },
		{ content: [{ type: "toolCall" }] },
		{ role: "user" },
		{ role: "toolResult" },
		{ timestamp: -1 },
		{ timestamp: Infinity },
	]) {
		assert.equal(time([own, { ...own, model: [{ ...answer, ...change }] }, summary]), NO_TIME);
	}
	assert.equal(time([own, summary], { run: {} }), NO_TIME);
	assert.equal(time([own, summary], { runFailure: { reason: "aborted" } }), NO_TIME);
});
