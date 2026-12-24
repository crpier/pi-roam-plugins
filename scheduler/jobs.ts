import { checkValue, type Static } from "@earendil-works/pi-roam/v1";
import { schemas } from "./schemas.ts";
import { first, next, type Schedule } from "./timing.ts";

type Create = Static<typeof schemas.create>;
type Update = Static<typeof schemas.update>;
export type Job = {
	id: string;
	owner: string;
	workspace: string;
	origin: string;
	name: string;
	prompt: string;
	schedule: Schedule;
	target: Exclude<Create["target"], { type: "current_session" }>;
	max_runs?: number | null;
	end_at?: string | null;
	runs: number;
	due: number;
	state: "active" | "paused" | "completed" | "cancelled" | "disabled";
	retryAt?: number;
	failures: number;
	destination?: string;
	previous?: { session: string; requestId: string };
	history: { at: string; due: string; session?: string; error?: string }[];
};
export const iso = (at: number) => new Date(at).toISOString();
export function parse<K extends keyof typeof schemas>(op: K, args: string): Static<(typeof schemas)[K]> {
	const value = JSON.parse(args);
	const problem = checkValue(schemas[op], value);
	if (problem !== undefined) throw new Error(String(problem));
	return value;
}
function destination(t: Create["target"], session: string) {
	return t.type === "current_session" ? { type: "existing_session" as const, session_id: session } : t;
}
function validate(j: Job) {
	if (!j.name.trim() || !j.prompt.trim()) throw new Error("Name and prompt cannot be blank");
	if (j.max_runs != null && j.max_runs <= j.runs) throw new Error("max_runs must exceed deliveries already made");
	if (j.end_at && first({ type: "once", at: j.end_at }, 0) < j.due)
		throw new Error("End date precedes the next occurrence");
	return j;
}
export function create(input: Create, owner: string, origin: string, workspace: string, id: string, now: number): Job {
	return validate({
		...input,
		id,
		owner,
		origin,
		workspace,
		target: destination(input.target, origin),
		due: first(input.schedule, now),
		runs: 0,
		state: "active",
		failures: 0,
		history: [],
	});
}
export function update(j: Job, patch: Update, session: string, now: number): Job {
	if (j.state === "cancelled" || j.state === "completed") throw new Error("Schedule has already ended");
	const { paused, ...fields } = patch;
	const changed = { ...j, ...fields, target: patch.target ? destination(patch.target, session) : j.target };
	if (patch.schedule) changed.due = first(patch.schedule, now);
	if (patch.schedule || patch.target) {
		delete changed.destination;
		delete changed.retryAt;
		changed.failures = 0;
	}
	if (paused !== undefined) changed.state = paused ? "paused" : "active";
	// A deliberate pause is not downtime. Skip paused recurring slots, keeping the interval anchor.
	if (j.state === "paused" && changed.state === "active" && changed.due <= now && changed.schedule.type !== "once")
		changed.due = following(changed, now);
	if (j.state !== "active" && changed.state === "active") delete changed.retryAt;
	return validate(changed);
}
function following(j: Job, now: number) {
	if (j.schedule.type === "interval") {
		const step = j.schedule.every_seconds * 1000;
		return j.due + (1 + Math.floor((now - j.due) / step)) * step;
	}
	return next(j.schedule, Math.max(j.due, now));
}
export function record(j: Job, now: number, result: { session: string } | { error: string; permanent: boolean }) {
	const info =
		"session" in result ? { session: result.session } : { error: result.error.slice(0, 512), session: j.destination };
	j.history.unshift({ at: iso(now), due: iso(j.due), ...info });
	j.history.length = Math.min(100, j.history.length);
	if ("error" in result) {
		if (result.permanent) j.state = "disabled";
		else j.retryAt = now + Math.min(900000, 5000 * 2 ** j.failures++);
		return;
	}
	delete j.destination;
	delete j.retryAt;
	j.failures = 0;
	j.previous = { session: result.session, requestId: requestId(j) };
	j.runs++;
	const upcoming = following(j, now);
	if (
		!Number.isFinite(upcoming) ||
		(j.max_runs != null && j.runs >= j.max_runs) ||
		(j.end_at && upcoming > Date.parse(j.end_at))
	)
		j.state = "completed";
	else j.due = upcoming;
}
export function view(j: Job) {
	return {
		id: j.id,
		name: j.name,
		prompt: j.prompt,
		target: j.target,
		schedule: j.schedule,
		state: j.state,
		runs: j.runs,
		max_runs: j.max_runs,
		end_at: j.end_at,
		next_at: j.state === "active" ? iso(j.due) : null,
		retry_at: j.retryAt ? iso(j.retryAt) : undefined,
		last: j.history[0],
		origin: j.origin,
		workspace: j.workspace,
	};
}
export function message(j: Job, now: number) {
	return `Scheduled prompt ${JSON.stringify({ name: j.name, id: j.id, scheduled_for: iso(j.due), delivered_at: iso(now), recurring: j.schedule.type !== "once", coalesced: following(j, j.due) <= now })}\n\n${j.prompt}`;
}
export function requestId(j: Job) {
	return `scheduler:${j.id}:${j.runs + 1}`;
}
