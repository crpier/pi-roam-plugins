import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { slots, port } from "./options.ts";
import { bounded, Failure, requireThat as check } from "./http.ts";
const scopes = (slot: string) =>
  slots
    .find((s) => s.id === slot)!
    .scopes.map((x) => "https://www.googleapis.com/auth/" + x);
const redirect_uri = `http://127.0.0.1:${port}/`;
async function grant(
  slot: string,
  fields: Record<string, string>,
  signal: AbortSignal,
) {
  const { text } = await bounded(
    "https://oauth2.googleapis.com/token",
    { method: "POST", body: new URLSearchParams(fields) },
    signal,
  );
  const token = JSON.parse(text);
  const granted = new Set(String(token.scope ?? "").split(/\s+/));
  const expected = scopes(slot);
  check(
    granted.size === expected.length && expected.every((s) => granted.has(s)),
    "needs_consent",
  );
  check(
    typeof token.access_token === "string" && token.access_token.length,
    "needs_consent",
  );
  return token;
}
const random = () => randomBytes(32).toString("base64url");
type Consent = {
  person: string;
  slot: string;
  client_id: string;
  client_secret: string;
  code_verifier: string;
  code?: string;
  close: () => void;
};
// Only the owner settings RPC starts this listener. Never put secrets in a tool result.
let pending: Consent | undefined;
export async function configure(
  person: string,
  slot: string,
  action: string,
  value: string,
  signal: AbortSignal,
): Promise<{ message: string } | { secret: string | null }> {
  const flow =
    pending?.person === person && pending.slot === slot ? pending : undefined;
  if (action === "remove" || action === "cancel") {
    flow?.close();
    return { secret: null };
  }
  if (action === "finish") {
    if (!flow) return { message: "Connection expired. Start again." };
    if (!flow.code) return { message: "Waiting for Google consent." };
    const { client_id, client_secret, code_verifier, code } = flow;
    flow.close();
    const { refresh_token } = await grant(
      slot,
      {
        client_id,
        client_secret,
        code_verifier,
        code,
        redirect_uri,
        grant_type: "authorization_code",
      },
      signal,
    );
    check(typeof refresh_token === "string" && refresh_token.length);
    return {
      secret: JSON.stringify({ client_id, client_secret, refresh_token }),
    };
  }
  check(action === "begin");
  if (pending && !flow)
    return { message: "Another connection is in progress. Try again later." };
  flow?.close();
  const { client_id, client_secret } = JSON.parse(value).installed;
  check(
    typeof client_id === "string" &&
      /^[\w.-]+\.apps\.googleusercontent\.com$/.test(client_id) &&
      typeof client_secret === "string" &&
      client_secret.length > 0,
  );
  const state = random(),
    code_verifier = random();
  const server = createServer(
    { maxHeaderSize: 8192, requestTimeout: 10000 },
    (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("Content-Security-Policy", "default-src 'none'");
      const params = new URLSearchParams(req.url?.slice(2));
      const code = params.get("code");
      if (
        req.method !== "GET" ||
        !req.url?.startsWith("/?") ||
        req.headers.host !== `127.0.0.1:${port}` ||
        params.get("state") !== state ||
        pending !== next ||
        next.code
      ) {
        res.writeHead(400);
        res.end("Invalid request.");
        return;
      }
      if (!code) {
        res.end("Connection cancelled.");
        next.close();
        return;
      }
      next.code = code;
      res.end("Return to Pi settings and choose Finish connection.");
      server.close();
    },
  );
  const next: Consent = {
    person,
    slot,
    client_id,
    client_secret,
    code_verifier,
    close() {
      if (pending === next) pending = undefined;
      clearTimeout(timer);
      server.close();
    },
  };
  const timer = setTimeout(() => next.close(), 300000);
  pending = next;
  try {
    await new Promise<void>((ok, fail) => {
      server.once("error", fail);
      server.listen(port, "127.0.0.1", () => ok());
    });
  } catch {
    next.close();
    return {
      message:
        "Loopback port unavailable. Wait five minutes or check your setup.",
    };
  }
  return {
    message:
      "https://accounts.google.com/o/oauth2/v2/auth?" +
      new URLSearchParams({
        client_id,
        state,
        redirect_uri,
        response_type: "code",
        scope: scopes(slot).join(" "),
        access_type: "offline",
        prompt: "consent",
        include_granted_scopes: "false",
        code_challenge: createHash("sha256")
          .update(code_verifier)
          .digest("base64url"),
        code_challenge_method: "S256",
      }),
  };
}
export type Row = Record<string, any>;
export type Call = (name: string, args: Row) => Promise<Row>;
export async function google(
  service: "gmail" | "calendar",
  slot: string,
  raw: string,
  signal: AbortSignal,
  tools: string[],
  writes: string[],
  work: (call: Call) => Promise<Row>,
  permitted: () => Promise<boolean>,
) {
  let sent = false;
  try {
    const { client_id, client_secret, refresh_token } = JSON.parse(raw);
    const access = await grant(
      slot,
      { client_id, client_secret, refresh_token, grant_type: "refresh_token" },
      signal,
    );
    const headers: Record<string, string> = {
      Authorization: "Bearer " + access.access_token,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    };
    let seq = 0;
    async function rpc(method: string, params: Row): Promise<Row> {
      const id = method === "notifications/initialized" ? undefined : ++seq;
      const r = await bounded(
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
        check(!event.error && event.result, "mcp_error");
        return event.result;
      }
      throw new Failure("invalid_response");
    }
    const { protocolVersion } = await rpc("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "raccoon-" + service, version: "0.4.0" },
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
      if (writes.includes(name)) {
        check(await permitted(), "permission_denied");
        sent = true;
      }
      const r = await rpc("tools/call", { name, arguments: args });
      check(!r.isError, "provider_refused");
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
      status: sent
        ? "uncertain"
        : e instanceof Failure
          ? e.message
          : "unavailable",
    });
  }
}
