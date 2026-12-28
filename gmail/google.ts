// Generated from provider-sdk/google.ts by scripts/provider-sdk.mjs. Edit the source.
import { googleAuth, type GoogleSlot } from "./google-auth.ts";
import { googleRequest, GoogleFailure, describe } from "./google-errors.ts";
import { Failure, requireThat as check } from "./http.ts";
export type Row = Record<string, any>;
export type Call = (name: string, args: Row) => Promise<Row>;
type ToolSet = { read: readonly string[]; write: readonly string[] };
export function googleProvider(config: {
  service: "calendar" | "gmail";
  version: string;
  port: number;
  slots: readonly GoogleSlot[];
  tools: Readonly<Record<string, ToolSet>>;
}) {
  const { service, version, slots, port } = config;
  const { configure, refresh } = googleAuth(port, slots);
  const bySlot = new Map(
    slots.map(({ id }) => {
      const spec = config.tools[id];
      if (!spec || !Object.hasOwn(config.tools, id))
        throw Error("Missing tool policy: " + id);
      const tools = [...spec.read, ...spec.write];
      if (new Set(tools).size !== tools.length)
        throw Error("Ambiguous tool policy: " + id);
      return [id, { tools, writes: new Set(spec.write) }] as const;
    }),
  );
  async function run(
    slot: string,
    raw: string,
    signal: AbortSignal,
    permitted: () => Promise<boolean>,
    work: (call: Call) => Promise<Row>,
  ) {
    let sent = false;
    try {
      const spec = bySlot.get(slot);
      check(spec, "invalid_slot");
      const { tools, writes } = spec;
      const access = await refresh(slot, raw, signal);
      const headers: Record<string, string> = {
        Authorization: "Bearer " + access,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      };
      let seq = 0;
      async function rpc(method: string, params: Row): Promise<Row> {
        const id = method === "notifications/initialized" ? undefined : ++seq;
        const r = await googleRequest(
          "mcp." + method,
          `https://${service}mcp.googleapis.com/mcp/v1self`,
          {
            headers,
            method: "POST",
            body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
          },
          signal,
        );
        if (id === undefined) return {};
        const session = r.headers.get("mcp-session-id");
        if (id === 1 && session) headers["Mcp-Session-Id"] = session;
        const text = r.text.trim();
        const events = text.startsWith("{")
          ? [text]
          : text
              .split(/\r?\n/)
              .filter((x) => x.startsWith("data:") && x.slice(5).trim())
              .map((x) => x.slice(5));
        for (const line of events) {
          const event = JSON.parse(line);
          if ("method" in event && "id" in event)
            throw new Failure("interaction_required");
          if (event.id !== id) continue;
          if (event.error)
            throw new GoogleFailure(
              "mcp_error",
              "mcp." + method,
              event.error.data?.error ?? event.error.data ?? event.error,
            );
          check(event.result, "mcp_error");
          return event.result;
        }
        throw new Failure("invalid_response");
      }
      const { protocolVersion } = await rpc("initialize", {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "raccoon-" + service, version },
      });
      check(
        ["2025-11-25", "2025-06-18", "2025-03-26"].includes(protocolVersion),
        "unsupported_protocol",
      );
      headers["MCP-Protocol-Version"] = protocolVersion;
      await rpc("notifications/initialized", {});
      const result = await work(async (name, args) => {
        if (name === "status") {
          const names = new Set(
            (await rpc("tools/list", {})).tools.map((x: Row) => x.name),
          );
          return {
            status: "connected",
            available: tools.filter((t) => names.has(t)),
            missing: tools.filter((t) => !names.has(t)),
          };
        }
        check(tools.includes(name), "unsupported");
        if (writes.has(name)) {
          check(await permitted(), "permission_denied");
          sent = true;
        }
        const r = await rpc("tools/call", { name, arguments: args });
        if (r.isError)
          throw new GoogleFailure(
            "provider_refused",
            "mcp.tools/call",
            r.structuredContent?.error,
          );
        const data =
          r.structuredContent ??
          JSON.parse(r.content.find((c: Row) => c.type === "text").text);
        check(
          data && typeof data === "object" && !Array.isArray(data),
          "invalid_response",
        );
        return data;
      });
      return JSON.stringify(result);
    } catch (e) {
      return JSON.stringify({
        ...(e instanceof GoogleFailure
          ? {
              diagnostic: {
                ...e.diagnostic,
                ...(sent ? { cause: e.message } : {}),
              },
            }
          : {}),
        status: sent
          ? "uncertain"
          : e instanceof Failure
            ? e.message
            : "unavailable",
      });
    }
  }

  // This settings-only check has no arbitrary tool input and never calls tools/call.
  async function testConnection(
    slot: string,
    secret: string,
    signal: AbortSignal,
  ) {
    const result = JSON.parse(
      await run(
        slot,
        secret,
        signal,
        async () => false,
        (call) => call("status", {}),
      ),
    );
    if (result.status !== "connected")
      return describe(result.status, result.diagnostic);
    return result.missing.length
      ? `Google responded. Missing tools: ${result.missing.join(", ")}`
      : "Google sign-in and tool discovery succeeded. No personal content requested.";
  }
  return { configure, run, testConnection };
}
