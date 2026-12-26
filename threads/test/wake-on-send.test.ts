import assert from "node:assert/strict";
import { it } from "node:test";
import type { PersonId } from "@earendil-works/pi-roam/v1";
import { INPUT_ENTRY } from "@earendil-works/pi-roam/v1/harness";
import { ChatEntry } from "@earendil-works/pi-roam/v1/sessions";
import { sentSince } from "../wake-on-send.ts";

const me = "me" as PersonId;
const author = { kind: "person", person: me, name: "Me" };
const input = { kind: INPUT_ENTRY, data: { author } };
const model = [{ timestamp: 501 }];

it("wakes only for the viewer's new input or chat, not earlier messages, replies or other senders", () => {
	const ignored = [
		{ ...input, model: [{ timestamp: 500 }] },
		{ kind: "pi.assistant", model },
		{ ...input, data: { author: { ...author, person: "other" } }, model },
		{ ...input, data: { author: { kind: "plugin" } }, model },
	];
	assert.equal(sentSince(ignored, me, 500, [], new Set()), false);
	assert.equal(sentSince([...ignored, { ...input, model }], me, 500, [], new Set()), true);
	const chat = { kind: ChatEntry.kind, data: { author, sentAt: 501 } };
	assert.equal(sentSince([chat], me, 500, [], new Set()), true);
});

it("wakes on a new queued follow-up without waiting for the agent to read it", () => {
	const initial = new Set([1]);
	assert.equal(sentSince([], me, 500, [{ id: 1, entry: input }], initial), false);
	assert.equal(sentSince([], me, 500, [{ id: 2, entry: input }], initial), true);
});
