import { createHash } from "node:crypto";

export const MIN_CACHE_TOKENS = 1024;
const MAX_ITEMS = 16384;

function object(input: unknown): input is Record<string, unknown> {
	return typeof input === "object" && input !== null && !Array.isArray(input);
}

function digest(json: string): string {
	return createHash("sha256").update(json).digest("base64url");
}

function responses(input: unknown) {
	if (
		!object(input) ||
		!Array.isArray(input.input) ||
		input.input.length === 0 ||
		input.input.length > MAX_ITEMS ||
		input.store !== false ||
		input.stream !== true ||
		input.previous_response_id != null ||
		input.conversation != null ||
		typeof input.prompt_cache_key !== "string" ||
		input.prompt_cache_key.length === 0
	)
		return undefined;
	return { body: input, items: input.input as unknown[] };
}

function fingerprint(body: Record<string, unknown>): string {
	// Everything except the appended input and the two response-only controls must match.
	const { input: _input, max_output_tokens: _maxTokens, tool_choice: _toolChoice, ...same } = body;
	const serialized = JSON.stringify(Object.fromEntries(Object.entries(same).sort(([a], [b]) => a.localeCompare(b))));
	return digest(serialized);
}

export type Prefix = Readonly<{ controls: string; items: readonly string[] }>;

export function capturePrefix(payload: unknown): Prefix | undefined {
	const parsed = responses(payload);
	if (!parsed) return undefined;
	const items = parsed.items.map((item) => digest(JSON.stringify(item)));
	return { controls: fingerprint(parsed.body), items };
}

export type GuardFailure = "prefix_mismatch" | "insufficient_room" | "output_cap_unsupported";

export function guardPayload(
	payload: unknown,
	seed: Prefix,
	prompt: string,
	room: {
		input: number;
		contextWindow: number;
		cap: number;
	},
): { payload: Record<string, unknown> } | { refusal: GuardFailure } {
	const parsed = responses(payload);
	if (
		!parsed ||
		fingerprint(parsed.body) !== seed.controls ||
		parsed.items.length <= seed.items.length ||
		!seed.items.every((hash, i) => digest(JSON.stringify(parsed.items[i])) === hash)
	)
		return { refusal: "prefix_mismatch" };
	// Reasoning-capable Responses models can end with pi-ai’s configuration_update item.
	const end = parsed.items.at(-1);
	const last = object(end) && end.type === "configuration_update" ? parsed.items.at(-2) : end;
	if (
		last === parsed.items[seed.items.length - 1] ||
		!object(last) ||
		last.role !== "user" ||
		!Array.isArray(last.content) ||
		last.content.length !== 1 ||
		!object(last.content[0]) ||
		last.content[0].type !== "input_text" ||
		last.content[0].text !== prompt
	) {
		return { refusal: "prefix_mismatch" };
	}
	const maxTokens = parsed.body.max_output_tokens;
	if (typeof maxTokens !== "number" || !Number.isSafeInteger(maxTokens) || maxTokens < 1000 || maxTokens > room.cap) {
		return { refusal: "output_cap_unsupported" };
	}
	// Start with measured input and allow for unmeasured items, new summary instructions, and provider overhead.
	// Images in the new suffix aren't covered by the measured prompt; don't estimate their tile cost from JSON.
	const suffix = parsed.items.slice(seed.items.length);
	const json = JSON.stringify(suffix);
	if (
		suffix.some(
			(item) =>
				object(item) &&
				Array.isArray(item.content) &&
				item.content.some((part: unknown) => object(part) && part.type === "input_image"),
		) ||
		room.input + Math.ceil(Buffer.byteLength(json) / 2) + maxTokens + 1024 > room.contextWindow
	) {
		return { refusal: "insufficient_room" };
	}
	// Keep the tool definitions (their order and schema are part of the prefix), but disallow issuing any calls.
	return { payload: { ...parsed.body, tool_choice: "none" } };
}
