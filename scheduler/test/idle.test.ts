import assert from "node:assert/strict";
import { it } from "node:test";
import { IDLE_MS, large, hasTime } from "../idle.ts";

it("waits 30 minutes and reserves five minutes for delivery", () => {
	assert.equal(IDLE_MS, 1_800_000);
	assert.equal(hasTime(undefined, 100), false);
	assert.equal(hasTime(300_100, 100), false);
	assert.equal(hasTime(300_101, 100), true);
	const usage = { totalTokens: 0, input: 100, output: 100, cacheRead: 79_800, cacheWrite: 0 };
	assert.equal(large(usage), false);
	assert.equal(large({ ...usage, cacheWrite: 1 }), true);
});
