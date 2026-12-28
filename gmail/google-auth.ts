// Generated from provider-sdk/google-auth.ts by scripts/provider-sdk.mjs. Edit the source.
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { Configure } from "./auth.ts";
import { googleRequest, GoogleFailure, describe } from "./google-errors.ts";
import { requireThat as check } from "./http.ts";
export interface GoogleSlot {
  readonly id: string;
  readonly scopes: readonly string[];
}

// One pending loopback flow per provider instance, never shared across services.
export function googleAuth(port: number, slots: readonly GoogleSlot[]) {
  if (
    new Set(slots.map((s) => s.id)).size !== slots.length ||
    slots.some(
      (s) =>
        !s.id || !s.scopes.length || new Set(s.scopes).size !== s.scopes.length,
    )
  )
    throw Error("Invalid Google grant configuration");
  const scopes = (slot: string) => {
    const config = slots.find((s) => s.id === slot);
    check(config?.scopes.length, "invalid_slot");
    return config.scopes.map((x) => "https://www.googleapis.com/auth/" + x);
  };

  async function grant(
    slot: string,
    fields: Record<string, string>,
    signal: AbortSignal,
  ) {
    const expected = scopes(slot);
    const { text } = await googleRequest(
      fields.grant_type === "refresh_token"
        ? "oauth.refresh"
        : "oauth.exchange",
      "https://oauth2.googleapis.com/token",
      { method: "POST", body: new URLSearchParams(fields) },
      signal,
    );
    const token = JSON.parse(text);
    const granted = new Set(String(token.scope ?? "").split(/\s+/));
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
    redirect_uri: string;
    state: string;
    code?: string;
    close: () => void;
  };
  // Only the owner settings RPC starts this listener. Never put secrets in a tool result.
  let pending: Consent | undefined;
  const configure: Configure = async (person, slot, action, value, signal) => {
    if (!slots.some((s) => s.id === slot)) return { message: "Invalid slot" };
    const flow =
      pending?.person === person && pending.slot === slot ? pending : undefined;
    if (action === "remove" || action === "cancel") {
      flow?.close();
      return { secret: null };
    }
    if (action === "finish") {
      if (!flow) return { message: "Connection expired. Start again." };
      // A remote browser cannot reach this Pi's loopback. Parse the owner's
      // pasted response as data only. Never fetch, log or echo the URL.
      if (!flow.code && value) {
        const prefix = flow.redirect_uri + "?";
        const params = new URLSearchParams(value.slice(prefix.length));
        if (
          !value.startsWith(prefix) ||
          value.includes("#") ||
          params.getAll("state").length !== 1 ||
          params.get("state") !== flow.state ||
          params.getAll("code").length !== 1 ||
          !params.get("code") ||
          params.has("error")
        ) {
          return {
            message:
              "Invalid return URL. Copy the full address from this sign-in’s redirect tab.",
          };
        }
        flow.code = params.get("code")!;
      }
      if (!flow.code) return { message: "Waiting for Google consent." };
      const { client_id, client_secret, code_verifier, code } = flow;
      flow.close();
      try {
        const { refresh_token } = await grant(
          slot,
          {
            client_id,
            client_secret,
            code_verifier,
            code,
            redirect_uri: flow.redirect_uri,
            grant_type: "authorization_code",
          },
          signal,
        );
        check(typeof refresh_token === "string" && refresh_token.length);
        return {
          secret: JSON.stringify({ client_id, client_secret, refresh_token }),
        };
      } catch (e) {
        if (e instanceof GoogleFailure)
          return { message: describe(e.message, e.diagnostic) };
        throw e;
      }
    }
    check(action === "begin");
    if (pending && !flow)
      return { message: "Another connection is in progress. Try again later." };
    flow?.close();
    const invalid = {
      message:
        "Choose a Google OAuth Desktop app JSON file, not a web client or service account.",
    };
    let client;
    try {
      client = JSON.parse(value)?.installed;
    } catch {
      return invalid;
    }
    const { client_id, client_secret } = client ?? {};
    if (
      typeof client_id !== "string" ||
      !/^[\w.-]+\.apps\.googleusercontent\.com$/.test(client_id) ||
      typeof client_secret !== "string" ||
      !client_secret
    )
      return invalid;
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
          `http://${req.headers.host}/` !== next.redirect_uri ||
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
      state,
      redirect_uri: "",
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
        server.listen(port, "127.0.0.1", () => {
          const bound = server.address();
          if (!bound || typeof bound === "string")
            return fail(Error("No loopback listener"));
          next.redirect_uri = `http://127.0.0.1:${bound.port}/`;
          ok();
        });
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
          redirect_uri: next.redirect_uri,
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
  };

  async function refresh(
    slot: string,
    raw: string,
    signal: AbortSignal,
  ): Promise<string> {
    const { client_id, client_secret, refresh_token } = JSON.parse(raw);
    const token = await grant(
      slot,
      { client_id, client_secret, refresh_token, grant_type: "refresh_token" },
      signal,
    );
    return token.access_token;
  }
  return { configure, refresh };
}
