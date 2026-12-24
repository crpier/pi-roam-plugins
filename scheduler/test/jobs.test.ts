import { it } from "node:test";
import assert from "node:assert/strict";
import { create, record, update, requestId, message } from "../jobs.ts";
const now = Date.parse("2026-04-04T00:00:00Z");
const hour = 3600000;
function make() {
	return create(
		{
			name: "metrics",
			prompt: "check metrics",
			target: { type: "current_session" },
			schedule: { type: "interval", every_seconds: 3600 },
		},
		"owner",
		"a",
		"ws",
		"1",
		now,
	);
}
it("coalesces a weekend once, preserving the hour and run limit", () => {
	const j = make();
	j.max_runs = 2;
	const late = now + 48 * hour + 15000;
	const key = requestId(j);
	assert.match(message(j, late), /"coalesced":true/);
	record(j, late, { session: "a" });
	assert.equal(j.due, now + 49 * hour);
	assert.equal(j.previous?.requestId, key);
	assert.equal(j.runs, 1);
	assert.notEqual(requestId(j), key);
	record(j, j.due, { session: "a" });
	assert.equal(j.state, "completed");
});
it("a late daily delivery never shifts the next local time", () => {
	const j = update(
		make(),
		{ id: "1", schedule: { type: "cron", expression: "0 9 * * *", timezone: "Europe/London" } },
		"b",
		now,
	);
	record(j, now + 72 * hour + 10 * hour, { session: "a" });
	assert.equal(j.due, now + 104 * hour);
	assert.equal(j.runs, 1);
});
it("failed delivery keeps the same request and new destination for restart; permanent failure disables", () => {
	const j = make();
	j.destination = "checkpoint";
	const key = requestId(j);
	record(j, j.due, { error: "offline", permanent: false });
	const loaded = JSON.parse(JSON.stringify(j));
	assert.equal(loaded.destination, "checkpoint");
	assert.equal(requestId(loaded), key);
	assert.equal(loaded.runs, 0);
	record(loaded, j.due + 5000, { error: "deleted", permanent: true });
	assert.equal(loaded.state, "disabled");
});
it("pause skips recurring slots, resolves current target at edit time and respects end date", () => {
	const j = update(make(), { id: "1", paused: true }, "a", now);
	const resumed = update(
		j,
		{ id: "1", paused: false, target: { type: "current_session" }, end_at: new Date(now + 5 * hour).toISOString() },
		"b",
		now + 4 * hour + 100,
	);
	assert.equal(resumed.due, now + 5 * hour);
	assert.deepEqual(resumed.target, { type: "existing_session", session_id: "b" });
	record(resumed, resumed.due, { session: "b" });
	assert.equal(resumed.state, "completed");
});
it("overdue one-shot runs once even after a long downtime", () => {
	const j = update(make(), { id: "1", schedule: { type: "once", at: new Date(now + hour).toISOString() } }, "a", now);
	record(j, now + 100 * hour, { session: "a" });
	assert.equal(j.state, "completed");
	assert.equal(j.runs, 1);
});
