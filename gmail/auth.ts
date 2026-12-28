// Generated from provider-sdk/auth.ts by scripts/provider-sdk.mjs. Edit the source.
// Only invoked behind the provider's owner-only setup RPC. A secret is for
// Pi Secrets, never for a settings response, tool result or diagnostic.
export type Configure = (
  person: string,
  slot: string,
  action: string,
  value: string,
  signal: AbortSignal,
) => Promise<{ message: string } | { secret: string | null }>;

export function apiKey(slotId: string): Configure {
  return async (_person, slot, action, value) => {
    if (slot !== slotId) return { message: "Invalid slot" };
    if (action === "remove") return { secret: null };
    if (
      action !== "begin" ||
      typeof value !== "string" ||
      !/^\S{1,512}$/.test(value)
    )
      return { message: "Invalid API key" };
    return { secret: value };
  };
}
