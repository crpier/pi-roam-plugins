import assert from "node:assert/strict";
import { test } from "node:test";
import { cacheFraction, matchMisses, severity, sessionTotal, summarize } from "../stats.ts";

const response = (output: number, total: number, durationMs?: number) => ({ usage: { input: 0, cacheRead: 0, cacheWrite: 0, output, cost: { total } }, durationMs });

test("totals all responses and weights throughput by response duration, not elapsed turn time", () => {
	assert.deepEqual(summarize([response(30, 0.125, 500), response(20, 0.25, 1500)], 5000, 10000), {
		details: { input: 0, cacheRead: 0, cacheWrite: 0, modelMs: 2000, sessionUsd: null,
			tools: 0, measuredTools: 0, toolMs: null, misses: 0, missUsd: null },
		endedAt: 10000, durationMs: 5000, outputTokens: 50, costUsd: 0.375,
		modelResponses: 2, measuredResponses: 2, averageTokensPerSecond: 25,
	});
});

test("untimed responses count toward tokens and cost but not throughput", () => {
	const stats = summarize([response(20, 0.125), response(30, 0.25, 600), response(1, 0, 0)], undefined, 9000);
	assert.equal(stats?.outputTokens, 51);
	assert.equal(stats?.costUsd, 0.375);
	assert.equal(stats?.durationMs, null);
	assert.equal(stats?.measuredResponses, 1);
	assert.equal(stats?.averageTokensPerSecond, 50);
});

test("no invented rate or summary when data is absent", () => {
	assert.equal(summarize([], 0, 1000), undefined);
	assert.equal(summarize([response(20, 0)], 0, 1000)?.averageTokensPerSecond, null);
});

test("cache share uses total prompt volume, including cache writes; misses aren't added to spend", () => {
	const a = response(10, 0.1, 200);
	const b = response(20, 0.2);
	a.usage.input = 100;
	b.usage.cacheRead = 800;
	b.usage.cacheWrite = 100;
	const stats = summarize([a, b], 0, 1000, [800, 700, undefined], [0.02, 0.01], 5)!;
	assert.equal(cacheFraction(stats.details!), 0.8);
	assert.equal(stats.costUsd, 0.1 + 0.2);
	assert.equal(stats.details?.missUsd, 0.03);
	assert.equal(stats.details?.sessionUsd, 5);
	assert.equal(stats.details?.modelMs, 200);
	assert.equal(stats.details?.toolMs, 1500);
	assert.equal(stats.details?.measuredTools, 2);
	assert.equal(stats.details?.tools, 3);
});

test("no invented percentages, times or costs for unavailable data", () => {
	const d = summarize([response(0, 0)], 0, 10, [undefined], [0.05, null])!.details!;
	assert.equal(cacheFraction(d), null);
	assert.equal(d.toolMs, null);
	assert.equal(d.missUsd, null);
	assert.equal(d.misses, 2);
	assert.equal(d.modelMs, null);
});

test("session snapshots include model and tool ledgers", () => {
	const spend = (total: number) => ({ cost: { total } });
	assert.equal(sessionTotal({ models: { a: spend(1), b: spend(2) }, tools: { c: spend(4) } }), 7);
});

test("consecutive partial misses count even when the second warning was suppressed", () => {
	const requests = [241, 245, 249, 254, 260, 264].map(id => ({ id, message: { timestamp: id * 1000 } }));
	const first = { tokens: 2420, read: 54178, idleMs: 29034, extraUsd: 0.018392, at: 260000 };
	const rows = matchMisses(requests, [
		{ id: 255, data: { ...first, at: 255000 } }, // abandoned response
		{ id: 259, data: first },
		{ id: 263, data: { tokens: 2570, read: 57722, idleMs: 5313, extraUsd: 0.019532, at: 264000, quiet: true } },
	]);
	assert.deepEqual(rows.map(r => [r.request, r.read + r.tokens, r.tokens]), [[5, 56598, 2420], [6, 60292, 2570]]);
	const stats = summarize([response(8029, 1.6168772)], 0, 453304, [], rows.map(r => r.extraUsd))!;
	assert.equal(stats.details!.misses, 2);
	assert.equal(stats.details!.missUsd!.toFixed(6), '0.037924');
	assert.equal(severity(stats.details!.missUsd, stats.costUsd)?.level, 'minor');
});

test("severity uses inclusive moderate boundaries and requires known pricing", () => {
	assert.equal(severity(0.05, 1)?.level, "moderate");
	assert.equal(severity(0.2, 1)?.level, "moderate");
	assert.equal(severity(0.21, 1)?.level, "severe");
	assert.equal(severity(null, 1), null);
	assert.equal(severity(1, 0), null);
});
