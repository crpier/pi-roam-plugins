import assert from "node:assert/strict";
import { it } from "node:test";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { control, type Edge, plan, subtree, TOOL } from "../policy.ts";

const main = "main" as ConversationKey;
const offered = ["read", "write", "bash", ...control];
function edge(name: string, parent = main) {
	return {
		...plan([], main, main, offered, [], { name }),
		parent,
		child: name as ConversationKey,
		status: "running",
		wait: false,
	} as Edge;
}
it("constrains child tools and depth by every ancestor and active policy", () => {
	const lead = edge("A");
	lead.tools = [TOOL, "read"];
	const worker = plan([lead], lead.child, main, offered, [], { maxDepth: 8, tools: offered }, 8);
	assert.equal(worker.maxDepth, 2);
	assert.deepEqual(worker.tools, ["read"]);
	assert.throws(() => plan([lead], lead.child, main, offered, [], {}, 1), /Depth/);
	assert.deepEqual(plan([], main, main, offered, [], { profile: "reviewer" }).tools, ["read"]);
	assert.equal(plan([], main, main, offered, [], {}, 3).maxDepth, 3);
	assert.throws(() => plan([{ ...lead, profile: "worker" }], lead.child, main, offered, [], {}), /live delegating/);
});
it("limits fanout and keeps cancellation within the selected branch", () => {
	const rows = ["A", "B", "C", "D"].map((n) => edge(n));
	assert.throws(() => plan(rows, main, main, offered, [], {}), /concurrency/);
	rows.push(edge("E", rows[0].child), edge("F", rows[1].child));
	assert.deepEqual(
		subtree(rows, rows[0].child).map((e) => e.name),
		["A", "E"],
	);
	rows[0].status = "answered";
	assert.equal(plan(rows, main, main, offered, [], {}).profile, "lead");
});
