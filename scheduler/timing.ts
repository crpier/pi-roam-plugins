export type Schedule =
	| { type: "once"; at: string }
	| { type: "interval"; every_seconds: number }
	| { type: "cron"; expression: string; timezone: string };

const minute = 60_000;
const months = "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split(" ");
const weekdays = "SUN MON TUE WED THU FRI SAT".split(" ");

function field(source: string, min: number, max: number, names: string[] = []) {
	const values = new Set<number>();
	function value(token: string) {
		const alias = names.indexOf(token.toUpperCase());
		const n = alias < 0 ? Number(token) : alias + min;
		if (!Number.isInteger(n) || n < min || n > max) throw new Error(`Invalid cron value: ${token}`);
		return n;
	}
	for (const part of source.split(",")) {
		const match = /^(\*|\d+|[a-z]{3})(?:-(\d+|[a-z]{3}))?(?:\/(\d+))?$/i.exec(part);
		if (!match || (match[1] === "*" && match[2])) throw new Error(`Invalid cron field: ${source}`);
		const from = match[1] === "*" ? min : value(match[1]!);
		const to = match[2] ? value(match[2]) : match[1] === "*" || match[3] ? max : from;
		const step = Number(match[3] ?? 1);
		if (from > to || step < 1 || !Number.isSafeInteger(step)) throw new Error(`Invalid cron range: ${part}`);
		for (let i = from; i <= to; i += step) values.add(i);
	}
	return values;
}

function nextCron(expression: string, timezone: string, after: number) {
	const parts = expression.trim().split(/\s+/);
	if (parts.length !== 5 || expression.length > 256) throw new Error("Expected a five-field cron expression");
	const minutes = field(parts[0]!, 0, 59);
	const hours = field(parts[1]!, 0, 23);
	const days = field(parts[2]!, 1, 31);
	const monthsOfYear = field(parts[3]!, 1, 12, months);
	const daysOfWeek = field(parts[4]!, 0, 7, weekdays);
	if (daysOfWeek.has(7)) daysOfWeek.add(0);
	// Traditional cron matches either day field when both are restricted.
	const eitherDay = !parts[2]!.startsWith("*") && !parts[4]!.startsWith("*");
	if (!timezone || /^[+-]/.test(timezone)) throw new Error("Expected an IANA timezone");
	const zone = new Intl.DateTimeFormat("en-US", { timeZone: timezone, timeZoneName: "longOffset" });
	function offset(at: number) {
		const name = zone.formatToParts(at).find((p) => p.type === "timeZoneName")?.value;
		if (name === "GMT") return 0;
		const match = /^GMT([+-])(\d\d):(\d\d)$/.exec(name ?? "");
		if (!match) throw new Error(`Unsupported timezone offset: ${name}`);
		return (match[1] === "-" ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3]));
	}

	// Walk forward in real minutes. A missing wall minute never runs; a repeated
	// wall minute runs twice. Bound impossible dates but allow century leap gaps.
	let at = (Math.floor(after / minute) + 1) * minute;
	const limit = at + 366 * 9 * 1440 * minute;
	let shift = offset(at);
	while (at < limit) {
		const local = new Date(at + shift * minute);
		const dom = days.has(local.getUTCDate());
		const dow = daysOfWeek.has(local.getUTCDay());
		const dayMatches = monthsOfYear.has(local.getUTCMonth() + 1) && (eitherDay ? dom || dow : dom && dow);
		const hour = local.getUTCHours();
		const min = local.getUTCMinutes();
		let skip: number;
		if (!dayMatches) skip = 1440 - hour * 60 - min;
		else if (!hours.has(hour)) skip = 60 - min;
		else if (!minutes.has(min)) {
			skip = 1;
			while (min + skip < 60 && !minutes.has(min + skip)) skip++;
		} else return at;

		// A jump to the next local midnight/hour must not jump over a clock
		// change. Resume at the transition and re-evaluate the calendar there.
		let dest = at + skip * minute;
		const endShift = offset(dest);
		if (endShift !== shift) {
			while (dest - at > minute) {
				const mid = at + Math.floor((dest - at) / (2 * minute)) * minute;
				if (offset(mid) === shift) at = mid;
				else dest = mid;
			}
			shift = endShift;
		}
		at = dest;
	}
	throw new Error("No cron occurrence in the next nine years; check the calendar date");
}

function once(at: string) {
	const iso = /^(\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/;
	const match = iso.exec(at);
	const time = Date.parse(at);
	if (!match || !Number.isFinite(time) || new Date(match[1]!).toISOString().slice(0, 10) !== match[1]) {
		throw new Error("Expected a valid ISO 8601 timestamp with Z or explicit offset");
	}
	return time;
}

/** First occurrence strictly after `after`, or Infinity for an elapsed one-shot.
 * For intervals, pass the previous scheduled time to preserve the cadence. */
export function next(schedule: Schedule, after: number): number {
	if (!Number.isFinite(new Date(after).getTime())) throw new Error("Invalid reference time");
	switch (schedule.type) {
		case "once": {
			const time = once(schedule.at);
			return time > after ? time : Infinity;
		}
		case "interval": {
			const seconds = schedule.every_seconds;
			const time = after + seconds * 1000;
			if (!Number.isSafeInteger(seconds) || seconds < 60 || !Number.isFinite(new Date(time).getTime())) {
				throw new Error("Expected a whole interval of at least 60 seconds within the calendar range");
			}
			return time;
		}
		case "cron":
			return nextCron(schedule.expression, schedule.timezone, after);
		default:
			throw new Error("Unknown schedule type");
	}
}

export function first(schedule: Schedule, now: number): number {
	const time = next(schedule, now);
	if (!Number.isFinite(time)) throw new Error("One-shot schedule must be in the future");
	return time;
}
