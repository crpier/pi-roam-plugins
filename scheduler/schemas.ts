import { bool, described, int, lit, nul, obj, opt, str, union } from "@earendil-works/pi-roam/v1";

// Both the harness and the server validate the same wire format.
const id = str({ min: 1, max: 128 });
const name = str({ min: 1, max: 160 });
const prompt = str({ min: 1, max: 32_000 });
const instant = described(str({ min: 1, max: 64 }), "ISO 8601 date and time with Z or a numeric UTC offset.");
const maxRuns = described(int({ min: 1 }), "Maximum number of accepted deliveries, not completed tasks.");
const schedule = union([
	obj({ type: lit("once"), at: instant }),
	obj({ type: lit("interval"), every_seconds: int({ min: 60 }) }),
	obj({
		type: lit("cron"),
		expression: described(str({ min: 1, max: 256 }), "Five fields: minute hour day-of-month month day-of-week."),
		timezone: described(str({ min: 1, max: 100 }), "IANA time zone, e.g. Europe/London."),
	}),
]);
const target = union([
	obj({ type: lit("current_session") }),
	obj({ type: lit("existing_session"), session_id: id }),
	obj({ type: lit("new_session"), title: opt(name) }),
]);

export const schemas = {
	create: obj({ name, prompt, schedule, target, end_at: opt(instant), max_runs: opt(maxRuns) }),
	list: obj({}),
	update: obj({
		id,
		name: opt(name),
		prompt: opt(prompt),
		schedule: opt(schedule),
		target: opt(target),
		paused: opt(bool()),
		end_at: opt(union([instant, nul()])),
		max_runs: opt(union([maxRuns, nul()])),
	}),
	cancel: obj({ id }),
	history: obj({ id: opt(id) }),
} as const;
