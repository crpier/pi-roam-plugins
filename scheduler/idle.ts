import type { Job } from "./jobs.ts";

export const IDLE_MS = 30 * 60_000;
export const DELIVERY_MARGIN = 5 * 60_000;

export function large(u: {
	totalTokens: number;
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
}) {
	return (u.totalTokens || u.input + u.output + u.cacheRead + u.cacheWrite) > 80_000;
}

export function targets(job: Job, session: string) {
	return job.state === "active" && job.target.type === "existing_session" && job.target.session_id === session;
}

export function hasTime(next: number | undefined, now: number) {
	return next !== undefined && next > now + DELIVERY_MARGIN;
}
