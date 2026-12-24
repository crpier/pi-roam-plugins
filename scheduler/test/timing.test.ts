import assert from "node:assert/strict";
import { test } from "node:test";
import { first, next, type Schedule } from "../timing.ts";

function cron(expression: string, timezone = "UTC"): Schedule {
	return { type: "cron", expression, timezone };
}

const now = Date.parse("2026-01-01T00:00:00Z");

test("once requires an explicit future instant, then expires", () => {
	const once = { type: "once", at: "2026-01-01T08:00:01.123+08:00" } as const;
	assert.equal(first(once, now), now + 1123);
	assert.equal(next(once, now + 1123), Infinity);
	assert.throws(() => first(once, now + 1123));
	for (const at of ["2026-02-29T00:00Z", "2026-01-01T11:00", "2026-04-31T12:00Z", "tomorrow"]) {
		assert.throws(() => first({ type: "once", at }, now));
	}
});

test("intervals are whole seconds from the reference instant", () => {
	const interval = { type: "interval", every_seconds: 61 } as const;
	const start = first(interval, now + 27);
	assert.equal(start, now + 61_027);
	assert.equal(next(interval, start), now + 122_027);
	for (const every_seconds of [0, -60, 59, 61.5, Infinity, NaN, Number.MAX_SAFE_INTEGER]) {
		assert.throws(() => first({ type: "interval", every_seconds }, now));
	}
});

test("cron uses local weekdays, step ranges, names and comma lists", () => {
	const job = cron("0,15-45/15 9-17 * JAN MON-FRI", "Asia/Kathmandu");
	const friday = Date.parse("2026-01-02T12:00Z"); // 17:45 local
	const monday = Date.parse("2026-01-05T03:15Z");
	assert.equal(first(job, friday), monday);
	assert.equal(next(job, monday + 123), monday + 15 * 60_000);
});

test("day fields use OR when both restricted; Sunday is 0 or 7", () => {
	for (const sun of ["sun", "0", "7"]) {
		const job = cron(`0 0 5 * ${sun}`);
		const sunday = Date.parse("2026-01-04T00:00Z");
		assert.equal(first(job, now), sunday);
		assert.equal(next(job, sunday), Date.parse("2026-01-05T00:00Z"));
	}
});

test("leap day search crosses non-leap centuries", () => {
	assert.equal(first(cron("0 0 29 FEB *"), Date.parse("2096-02-29T00:00Z")), Date.parse("2104-02-29T00:00Z"));
});

test("spring-forward skips missing wall minutes without shifting future occurrences", () => {
	const job = cron("30 2 * * *", "America/New_York");
	assert.equal(next(job, Date.parse("2026-03-07T07:30Z")), Date.parse("2026-03-09T06:30Z"));
});

test("fall-back includes both matching wall minutes", () => {
	const job = cron("30 1 * * *", "America/New_York");
	const earlier = Date.parse("2026-11-01T05:30Z");
	assert.equal(first(job, earlier - 1), earlier);
	assert.equal(next(job, earlier), Date.parse("2026-11-01T06:30Z"));
});

test("a day skipped across a clock change still reaches the first available local midnight", () => {
	const job = cron("0 0 * * MON", "Europe/London");
	assert.equal(next(job, Date.parse("2026-03-29T00:00Z")), Date.parse("2026-03-29T23:00Z"));
});

test("invalid fields, impossible dates and unknown zones are rejected", () => {
	for (const expression of ["* * *", "* * * * * *", "*/0 * * * *", "0 24 * * *", "* * 30 2 *", "0 8 * * FRI-MON", "* * * * 8"]) {
		assert.throws(() => first(cron(expression), now));
	}
	assert.throws(() => first(cron("* * * * *", "not/a_zone"), now));
});
