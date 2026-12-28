import assert from "node:assert/strict";
import test from "node:test";
import { googleProvider } from "./google.ts";
import { configure as key } from "../transcripts/provider.ts";
import { execute as calendar } from "../calendar/provider.ts";

const signal = new AbortController().signal;
const config = {
  service: "gmail",
  version: "0.0.0",
  port: 0,
  slots: [{ id: "sample", scopes: ["gmail.readonly"] }],
  tools: { sample: { read: ["get_message"], write: [] } },
};
const scope = "https://www.googleapis.com/auth/gmail.readonly";
const installed = {
  client_id: "fixture.apps.googleusercontent.com",
  client_secret: "fixture",
};
const secret = JSON.stringify({
  ...installed,
  refresh_token: "fixture-refresh",
});

test("Supadata setup accepts one key, rejects bad inputs and supports removal", async () => {
  const setup = (value, action = "begin", slot = "key") =>
    key("owner", slot, action, value, signal);
  assert.deepEqual(await setup("fixture-key"), { secret: "fixture-key" });
  assert.deepEqual(await setup("", "remove"), { secret: null });
  for (const v of ["", "bad key", "x".repeat(513)])
    assert.ok("message" in (await setup(v)));
  assert.ok("message" in (await setup("fixture", "begin", "other")));
});
test("missing or ambiguous slot definitions are refused before service use", () => {
  assert.throws(
    () => googleProvider({ ...config, tools: {} }),
    /Missing tool policy/,
  );
  assert.throws(
    () =>
      googleProvider({ ...config, slots: [...config.slots, ...config.slots] }),
    /Invalid Google grant/,
  );
  assert.throws(
    () =>
      googleProvider({
        ...config,
        tools: { sample: { read: ["x"], write: ["x"] } },
      }),
    /Ambiguous/,
  );
});

test("isolated OAuth loopback with synthetic consent exchanges the same redirect once", async (t) => {
  const a = googleProvider(config),
    b = googleProvider(config);
  const start = (p) =>
    p.configure(
      "owner",
      "sample",
      "begin",
      JSON.stringify({ installed }),
      signal,
    );
  const finish = (p, person = "owner") =>
    p.configure(person, "sample", "finish", "", signal);
  t.after(async () => {
    for (const p of [a, b])
      await p.configure("owner", "sample", "cancel", "", signal);
  });
  const link = new URL((await start(a)).message);
  const other = new URL((await start(b)).message);
  const redirect = link.searchParams.get("redirect_uri");
  assert.equal(new URL(redirect).hostname, "127.0.0.1");
  assert.notEqual(redirect, other.searchParams.get("redirect_uri"));
  assert.equal(link.searchParams.get("scope"), scope);
  assert.equal(link.searchParams.get("code_challenge_method"), "S256");
  const callback = new URL(redirect);
  callback.searchParams.set("state", link.searchParams.get("state"));
  callback.searchParams.set("code", "synthetic");
  const res = await fetch(callback, { redirect: "error" });
  assert.equal(res.status, 200);
  await res.text();
  assert.match((await finish(b)).message, /Waiting/);
  assert.match((await finish(a, "different")).message, /expired/);
  const exchanges = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    exchanges.push([
      url,
      init.body.get("redirect_uri"),
      init.body.get("grant_type"),
    ]);
    return Response.json({
      scope,
      access_token: "fixture",
      refresh_token: "fixture-refresh",
    });
  });
  assert.deepEqual(await finish(a), { secret });
  assert.match((await finish(a)).message, /expired/);
  assert.deepEqual(exchanges, [
    ["https://oauth2.googleapis.com/token", redirect, "authorization_code"],
  ]);
});

function fakeGoogle(t, granted) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (url === "https://oauth2.googleapis.com/token")
      return Response.json({ scope: granted, access_token: "fixture" });
    const { id, method, params } = JSON.parse(init.body);
    calls.push([url, method, params?.name]);
    if (method === "tools/call") throw Error("synthetic dropped response");
    return Response.json({ id, result: { protocolVersion: "2025-11-25" } });
  });
  return calls;
}
test("mismatched scopes stop before MCP; undeclared tools never dispatch", async (t) => {
  const p = googleProvider(config);
  const run = () =>
    p.run(
      "sample",
      secret,
      signal,
      async () => true,
      (call) => call("unlisted", {}),
    );
  const urls = fakeGoogle(t, scope + " extra");
  assert.equal(JSON.parse(await run()).status, "needs_consent");
  assert.deepEqual(urls, []);
  t.mock.restoreAll();
  const calls = fakeGoogle(t, scope);
  assert.equal(JSON.parse(await run()).status, "unsupported");
  assert.deepEqual(
    calls.map((x) => x[1]),
    ["initialize", "notifications/initialized"],
  );
});
for (const permit of [false, true])
  test(`Calendar ${permit ? "does not replay a lost write" : "rechecks before writing"}`, async (t) => {
    const calls = fakeGoogle(
      t,
      "https://www.googleapis.com/auth/calendar.events",
    );
    const out = await calendar(
      {
        op: "create",
        summary: "Fixture",
        start: "2030-01-01T10:00:00",
        end: "2030-01-01T11:00:00",
      },
      secret,
      signal,
      async () => permit,
    );
    assert.equal(
      JSON.parse(out).status,
      permit ? "uncertain" : "permission_denied",
    );
    assert.deepEqual(
      calls.filter((x) => x[1] === "tools/call"),
      permit
        ? [
            [
              "https://calendarmcp.googleapis.com/mcp/v1self",
              "tools/call",
              "create_event",
            ],
          ]
        : [],
    );
  });

test("private remote return validates the exact grant and exchanges a synthetic code once", async (t) => {
  const p = googleProvider(config);
  const setup = (action, value, who = "owner") =>
    p.configure(who, "sample", action, value, signal);
  t.after(() => setup("cancel", ""));
  for (const value of ["not json", JSON.stringify({ web: installed })])
    assert.match((await setup("begin", value)).message, /Desktop app/);
  const link = new URL(
    (await setup("begin", JSON.stringify({ installed }))).message,
  );
  const redirect = link.searchParams.get("redirect_uri");
  const value =
    redirect +
    "?" +
    new URLSearchParams({
      state: link.searchParams.get("state"),
      code: "synthetic/test",
    });
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push([url, init.body.get("code"), init.body.get("redirect_uri")]);
    return Response.json({
      scope,
      access_token: "fixture",
      refresh_token: "fixture-refresh",
    });
  });
  assert.match((await setup("finish", value, "other")).message, /expired/);
  for (const wrong of [
    value.replace(redirect, "https://invalid.example/"),
    value + "&state=other",
    value + "&code=other",
    value.replace("state=", "state=bad"),
    value + "&error=denied",
  ])
    assert.match((await setup("finish", wrong)).message, /Invalid return URL/);
  assert.equal(calls.length, 0);
  assert.deepEqual(await setup("finish", value), { secret });
  assert.match((await setup("finish", value)).message, /expired/);
  assert.deepEqual(calls, [
    ["https://oauth2.googleapis.com/token", "synthetic/test", redirect],
  ]);
});

test("safe Google diagnostics distinguish refresh, discovery, and call failures without replay", async (t) => {
  const p = googleProvider({
    ...config,
    tools: { sample: { read: ["get_message"], write: ["create_draft"] } },
  });
  const calls = [];
  const error = {
    status: "PERMISSION_DENIED",
    message: "sensitive mail",
    details: [
      {
        "@type": "type.googleapis.com/google.rpc.ErrorInfo",
        reason: "SERVICE_DISABLED",
        metadata: {
          service: "gmailmcp.googleapis.com",
          consumer: "private-project",
          url: "https://private.example",
        },
      },
    ],
  };
  let failAt = "oauth",
    body = JSON.stringify({
      error: "invalid_grant",
      error_description: "private token",
    });
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const { method, id } = url.includes("oauth2.")
      ? { method: "oauth" }
      : JSON.parse(init.body);
    calls.push(method);
    if (method === failAt) return new Response(body, { status: 403 });
    if (method === "oauth")
      return Response.json({ scope, access_token: "private-token" });
    if (failAt === "rpc" && method === "tools/list")
      return Response.json({ id, error: { message: "private", data: error } });
    return Response.json({
      id,
      result: {
        protocolVersion: "2025-11-25",
        tools: [
          { name: "get_message" },
          { name: "create_draft" },
          { name: "private-tool" },
        ],
      },
    });
  });
  const check = () => p.testConnection("sample", secret, signal);
  const run = async (name) =>
    JSON.parse(
      await p.run(
        "sample",
        secret,
        signal,
        async () => true,
        (call) => call(name, {}),
      ),
    );
  assert.equal(
    await check(),
    "oauth.refresh · http_403 · invalid_grant · The grant is invalid or expired. Start a new connection.",
  );
  assert.deepEqual(calls, ["oauth"]);
  failAt = "initialize";
  body = JSON.stringify({ error });
  const out = await run("get_message");
  assert.deepEqual(out, {
    status: "http_403",
    diagnostic: {
      stage: "mcp.initialize",
      reason: "SERVICE_DISABLED",
      service: "gmailmcp.googleapis.com",
      hint: "Check API enablement in the OAuth client’s Google Cloud project.",
    },
  });
  failAt = "tools/list";
  for (const malformed of [
    "private",
    JSON.stringify({
      error: {
        message: "private",
        status: "private",
        details: [{ reason: "private" }],
      },
    }),
    JSON.stringify({ error, pad: "x".repeat(17000) }),
  ]) {
    body = malformed;
    assert.equal(await check(), "mcp.tools/list · http_403");
  }
  body =
    "data: " +
    JSON.stringify({ error: { data: { error }, message: "private" } }) +
    "\n\n";
  assert.match(await check(), /^mcp.tools\/list · http_403 · SERVICE_DISABLED/);
  body = JSON.stringify({
    error: { message: "Access blocked by administrator: private@example.com" },
  });
  assert.equal(
    await check(),
    "mcp.tools/list · http_403 · Possible cause: ADMIN_POLICY",
  );
  body = "Please accept the terms of service: private@example.com";
  assert.equal(
    await check(),
    "mcp.tools/list · http_403 · Possible cause: TERMS_REQUIREMENT",
  );
  failAt = "rpc";
  assert.match(
    await check(),
    /^mcp.tools\/list · mcp_error · SERVICE_DISABLED/,
  );
  failAt = "none";
  assert.match(await check(), /^Google sign-in and tool discovery succeeded/);
  assert.ok(!calls.includes("tools/call"));
  failAt = "tools/call";
  body = JSON.stringify({
    error: { status: "PERMISSION_DENIED", message: "private" },
  });
  const write = await run("create_draft");
  assert.equal(write.status, "uncertain");
  assert.equal(write.diagnostic.reason, "PERMISSION_DENIED");
  assert.equal(write.diagnostic.stage, "mcp.tools/call");
  assert.ok(!JSON.stringify(write).includes("private"));
  assert.equal(calls.filter((x) => x === "tools/call").length, 1);
});
