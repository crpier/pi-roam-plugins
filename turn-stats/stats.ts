export type Response = {
	readonly durationMs?: number;
	readonly usage: { readonly input: number; readonly cacheRead: number; readonly cacheWrite: number; readonly output: number; readonly cost: { readonly total: number } };
};

type Spend = Record<string, { cost: { total: number } }>;

export function sessionTotal(ledger: { models: Spend; tools: Spend }): number | null {
	const total = [...Object.values(ledger.models), ...Object.values(ledger.tools)]
		.reduce((sum, item) => sum + item.cost.total, 0);
	return Number.isFinite(total) ? total : null;
}

export type TurnDetails = {
	input: number;
	cacheRead: number;
	cacheWrite: number;
	modelMs: number | null;
	toolMs: number | null;
	tools: number;
	measuredTools: number;
	misses: number;
	missUsd: number | null;
	sessionUsd: number | null;
};

export function cacheFraction({ input, cacheRead, cacheWrite }: TurnDetails): number | null {
	const prompt = input + cacheRead + cacheWrite;
	return prompt > 0 ? cacheRead / prompt : null;
}

export type TurnMetrics = {
	endedAt: number;
	details?: TurnDetails; // Older entries predate the expandable breakdown.
	durationMs: number | null;
	outputTokens: number;
	costUsd: number;
	modelResponses: number;
	measuredResponses: number;
	averageTokensPerSecond: number | null;
};

export function summarize(
	responses: Iterable<Response>, startedAt: number | undefined, endedAt: number,
	toolTimes: readonly (number | undefined)[] = [], misses: readonly (number | null)[] = [], sessionUsd: number | null = null,
): TurnMetrics | undefined {
	let input = 0;
	let cacheRead = 0;
	let cacheWrite = 0;
	let outputTokens = 0;
	let costUsd = 0;
	let measuredTokens = 0;
	let modelMs = 0;
	let modelResponses = 0;
	let measuredResponses = 0;
	for (const { usage, durationMs } of responses) {
		input += usage.input;
		cacheRead += usage.cacheRead;
		cacheWrite += usage.cacheWrite;
		outputTokens += usage.output;
		costUsd += usage.cost.total;
		modelResponses++;
		if (durationMs !== undefined && Number.isFinite(durationMs) && durationMs > 0) {
			modelMs += durationMs;
			measuredTokens += usage.output;
			measuredResponses++;
		}
	}
	if (!modelResponses) return undefined;
	const measured = toolTimes.filter((ms): ms is number => ms !== undefined && Number.isFinite(ms) && ms >= 0);
	const priced = misses.filter((cost): cost is number => cost !== null);
	return {
		details: {
			input, cacheRead, cacheWrite, sessionUsd, modelMs: measuredResponses ? modelMs : null,
			tools: toolTimes.length, measuredTools: measured.length,
			toolMs: measured.length ? measured.reduce((sum, ms) => sum + ms, 0) : null,
			misses: misses.length,
			missUsd: priced.length && priced.length === misses.length ? priced.reduce((sum, usd) => sum + usd, 0) : null,
		},
		endedAt,
		durationMs: startedAt !== undefined ? Math.max(0, endedAt - startedAt) : null,
		outputTokens, costUsd, modelResponses, measuredResponses,
		averageTokensPerSecond: modelMs > 0 ? (measuredTokens * 1000) / modelMs : null,
	};
}
