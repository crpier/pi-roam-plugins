import { invalid } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { TaskId } from "@earendil-works/pi-roam/v1/worker";
import { defaults } from "./contract.ts";
export const TOOL = "crpier_delegate";
export const LIST = `${TOOL}_list`;
export const STOP = `${TOOL}_stop`;
export const control = [TOOL, LIST, STOP];
// Operator-owned defaults. Profiles name direct tools, never dynamic namespaces or unrestricted access.
export const limits = { active: 8, children: 4, history: 128 };
export const profiles = {
	lead: {
		name: "Lead",
		tools: ["read", "edit", "write", "bash", ...control],
		instructions:
			"Coordinate the task. If you delegate asynchronously, return a brief progress note now; child reports resume you. Synthesize the results.",
	},
	worker: {
		name: "Worker",
		tools: ["read", "edit", "write", "bash"],
		instructions: "Complete your assigned task directly and describe the result and verification.",
	},
	reviewer: {
		name: "Reviewer",
		tools: ["read"],
		instructions: "Review only. Report findings with evidence. Do not edit.",
	},
};
export type Profile = keyof typeof profiles;
export type Outcome = { state: "answered" | "failed" | "stopped"; text: string };
export type Edge = {
	parent: ConversationKey;
	child: ConversationKey;
	call: string;
	job: TaskId<Outcome>;
	profile: Profile;
	name: string;
	depth: number;
	maxDepth: number;
	tools: string[];
	wait: boolean;
	status: "starting" | "running" | "stopping" | Outcome["state"];
	latest?: string;
	summary?: string;
};
export function active(row: Edge) {
	return ["starting", "running", "stopping"].includes(row.status);
}
export function plan(
	edges: Edge[],
	parent: ConversationKey,
	main: ConversationKey,
	offered: string[],
	taken: string[],
	args: { profile?: Profile; name?: string; maxDepth?: number; tools?: string[] },
	cap = defaults.maxDepth,
) {
	const source = edges.find((e) => e.child === parent);
	if (parent !== main && (!source || source.status !== "running" || source.profile !== "lead"))
		throw invalid("args", "Not a live delegating parent");
	const depth = (source?.depth ?? 0) + 1;
	const maxDepth = Math.min(args.maxDepth ?? cap, source?.maxDepth ?? cap, cap);
	if (depth > maxDepth) throw invalid("args", "Depth limit reached");
	const running = edges.filter(active);
	if (running.length >= limits.active || running.filter((e) => e.parent === parent).length >= limits.children)
		throw invalid("args", "Delegation concurrency limit reached");
	if (edges.length >= limits.history) throw invalid("args", "Session history limit reached; start a fresh session");
	const profile = args.profile ?? (depth === maxDepth ? "worker" : "lead");
	const spec = profiles[profile];
	const occupied = new Set(["main", ...taken, ...edges.map((row) => row.name)]);
	let name = args.name?.trim() ?? spec.name;
	if (args.name !== undefined && (!name || occupied.has(name)))
		throw invalid("args", "Choose a nonempty, unused name");
	for (let n = 2; occupied.has(name); n++) name = `${spec.name} ${n}`;
	const tools = spec.tools.filter(
		(t) =>
			offered.includes(t) &&
			(!source || source.tools.includes(t)) &&
			(!args.tools || args.tools.includes(t)) &&
			(depth < maxDepth || !control.includes(t)),
	);
	return { depth, maxDepth, name, profile, tools };
}
export function subtree(edges: Edge[], root: ConversationKey) {
	const keys = new Set([root]);
	return edges.filter((row) => {
		if (keys.has(row.parent)) keys.add(row.child);
		return keys.has(row.child);
	});
}
