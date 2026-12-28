import assert from "node:assert/strict";
import test from "node:test";
import { allowed, validRules } from "./policy.ts";
import { execute, slotFor } from "./provider.ts";
import { slots } from "./options.ts";

test("only reads by default; independent opt-ins and no cross-slot grants", () => {
  for (const op of [
    undefined,
    "status",
    "labelStatus",
    "ids",
    "search",
    "labels",
    "thread",
    "read",
  ]) {
    assert.equal(allowed(slotFor({ op }), op, []), true);
  }
  for (const [rule, ops] of Object.entries({
    draft: ["draft"],
    file: ["archive", "file", "label", "unlabel"],
    manage: ["create", "rename"],
  })) {
    for (const op of ops) {
      const slot = slotFor({ op });
      assert.equal(allowed(slot, op, []), false);
      for (const id of ["draft", "file", "manage"])
        assert.equal(allowed(slot, op, [id]), id === rule);
    }
  }
});
test("unsupported actions and malformed settings fail closed", () => {
  for (const op of ["send", "delete", "constructor", "__proto__", null, {}])
    assert.equal(allowed("mail", op, ["file", "draft"]), false);
  for (const rules of [
    null,
    {},
    ["manage"],
    ["file", "file"],
    ["draft", "send"],
  ])
    assert.equal(validRules("mail", rules), false);
});
for (const permit of [false, true])
  test(`recheck after MCP initialization: ${permit ? "allow" : "revoke"} draft`, async (t) => {
    const events = [];
    t.mock.method(globalThis, "fetch", async (url, options) => {
      if (url === "https://oauth2.googleapis.com/token")
        return Response.json({
          access_token: "synthetic",
          scope: slots[0].scopes
            .map((x) => "https://www.googleapis.com/auth/" + x)
            .join(" "),
        });
      const { id, method, params } = JSON.parse(options.body);
      events.push(method);
      if (method === "tools/call") events.push(params.name);
      return Response.json({
        id,
        result:
          method === "initialize"
            ? { protocolVersion: "2025-11-25" }
            : { structuredContent: { id: "fixture" } },
      });
    });
    const response = await execute(
      {
        op: "draft",
        to: "test@example.com",
        body: "synthetic",
        subject: "test",
      },
      JSON.stringify({
        client_id: "test",
        client_secret: "test",
        refresh_token: "test",
      }),
      new AbortController().signal,
      async () => {
        events.push("recheck");
        return permit;
      },
    );
    assert.deepEqual(events, [
      "initialize",
      "notifications/initialized",
      "recheck",
      ...(permit ? ["tools/call", "create_draft"] : []),
    ]);
    assert.equal(
      JSON.parse(response).status,
      permit ? "draft_created" : "permission_denied",
    );
  });
