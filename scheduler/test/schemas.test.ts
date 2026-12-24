import assert from "node:assert/strict";
import { test } from "node:test";
import { checkValue } from "@earendil-works/pi-roam/v1";
import { schemas } from "../schemas.ts";

const create = {
	name: "Check usage",
	prompt: "Report usage of onboarding.",
	schedule: { type: "interval", every_seconds: 60 },
	target: { type: "current_session" },
};

test("scheduler tools accept three kinds of timing and destination", () => {
	assert.equal(checkValue(schemas.create, create), undefined);
	assert.equal(checkValue(schemas.create, {
		...create,
		schedule: { type: "cron", expression: "0 9 * * MON", timezone: "Europe/London" },
		target: { type: "new_session", title: "Report" },
		max_runs: 4,
	}), undefined);
	assert.equal(checkValue(schemas.create, {
		...create,
		schedule: { type: "once", at: "2030-01-10T00:00:00Z" },
		target: { type: "existing_session", session_id: "target" },
	}), undefined);
});

test("tools reject caller-supplied identity, mixed destinations, missing zone and short intervals", () => {
	for (const patch of [
		{ person: "other" },
		{ target: { type: "current_session", session_id: "other" } },
		{ schedule: { type: "cron", expression: "0 9 * * MON" } },
		{ schedule: { type: "interval", every_seconds: 59 } },
	]) {
		assert.notEqual(checkValue(schemas.create, { ...create, ...patch }), undefined);
	}
});

test("partial updates can remove either limit and pause or resume by ID", () => {
	assert.equal(checkValue(schemas.update, { id: "1", end_at: null, max_runs: null, paused: true }), undefined);
	assert.equal(checkValue(schemas.update, { id: "1", paused: false }), undefined);
	assert.notEqual(checkValue(schemas.update, { paused: false }), undefined);
});
