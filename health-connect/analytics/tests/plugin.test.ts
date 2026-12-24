import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { spawn } from "node:child_process";
import {
  BACKGROUND_CONTEXT as ctx,
  Workspace,
} from "@earendil-works/pi-roam/v1";
import {
  testHarness,
  testServer,
  TEST_MODEL_PROVIDER,
  owner,
  person,
} from "@earendil-works/pi-roam/v1/testing";
import {
  fauxAssistantMessage,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-roam/v1/worker";
import { Health } from "../plugin/contract.ts";
const root = process.cwd() + "/plugin";
const path = process.cwd() + "/test.sock";
async function serveFixture(t: import("node:test").TestContext) {
  const stats = { active: 0, peak: 0, drop: 0, calls: 0 };
  const socket = createServer((s) => {
    stats.calls++;
    stats.active++;
    stats.peak = Math.max(stats.active, stats.peak);
    s.once("close", () => stats.active--);
    if (stats.active > 3 || stats.drop > 0) {
      if (stats.drop > 0) stats.drop--;
      s.destroy();
      return;
    }
    const child = spawn("python3", ["reader.py", "fixture.sqlite"]);
    s.pipe(child.stdin);
    child.stdout.pipe(s);
  });
  await new Promise<void>((r) => socket.listen(path, r));
  t.after(() => socket.close());
  return stats;
}
test("ordinary session reads until shared", async (t) => {
  const stats = await serveFixture(t);
  const server = await testServer(
    { plugins: [root, TEST_MODEL_PROVIDER] },
    ctx,
  );
  t.after(async () => {
    await server.close(ctx);
  });
  const h = await testHarness(server, { plugins: [root] }, ctx);
  try {
    const done = fauxAssistantMessage([fauxText("ok")]);
    h.respond([done]);
    await h.ask("inherited", ctx);
    assert.equal(h.sections().has("raccoon-health"), true);
    const principal = await owner(server, ctx);
    const id = await server.host.root(
      async (c) => {
        const w = await c.get(Workspace, { workspace: h.workspace });
        await w.setPrivate!({ private: false }, c);
        return (
          await w.makeThing!(
            {
              name: "Health",
              kind: Health.name,
              input: { disabled: ["manage"] },
            },
            c,
          )
        ).thing;
      },
      ctx,
      { principal },
    );
    await h.held(id, (held) => held.granted.has("use"), ctx);
    h.respond([done]);
    await h.ask("ordinary owner session", ctx);
    assert.match(
      JSON.stringify([...h.sections()]),
      /Only on a personal health request/,
    );
    h.respond([
      fauxAssistantMessage(
        [
          fauxToolCall("codemode", {
            code: 'return await tools.raccoon__health__tools__read({table:"weight",start:"latest",days:1})',
          }),
        ],
        { stopReason: "toolUse" },
      ),
      done,
    ]);
    await h.ask("How was my sleep?", ctx);
    assert.match(
      JSON.stringify([...h.sections()]),
      /Only on a personal health request/,
    );
    assert.match(h.results().at(-1)!.text, /source_group/i);
    const batch = async () => {
      h.respond([
        fauxAssistantMessage(
          [
            fauxToolCall("codemode", {
              code: `return await Promise.all(['weight','lean_mass','bone_mass','body_water','respiration','temperature','skin'].map(async table=>{const r=JSON.parse((await tools.raccoon__health__tools__read({table,start:'latest',days:1})).data);return r.table===table&&Array.isArray(r.rows)?table:r.error}))`,
            }),
          ],
          { stopReason: "toolUse" },
        ),
        done,
      ]);
      await h.ask("Compare recent measurements", ctx);
      return h.results().at(-1)!.text;
    };
    stats.drop = 1;
    const result = await batch();
    for (const table of [
      "weight",
      "lean_mass",
      "bone_mass",
      "body_water",
      "respiration",
      "temperature",
      "skin",
    ])
      assert.ok(result.includes(table), result);
    assert.ok(stats.peak <= 3);
    await person(
      server,
      { name: "Guest", in: [h.workspace], role: "viewer" },
      ctx,
    );
    h.respond([
      fauxAssistantMessage(
        [
          fauxToolCall("codemode", {
            code: 'return await tools.raccoon__health__tools__read({table:"weight",start:"latest",days:1})',
          }),
        ],
        { stopReason: "toolUse" },
      ),
      done,
    ]);
    await h.ask("try while shared", ctx);
    assert.doesNotMatch(h.results().at(-1)!.text, /source_group/i);
    assert.match(h.results().at(-1)!.text, /owner-only|forbidden/i);
  } finally {
    await h.close(ctx);
  }
});

test("private inherits global on, shared excluded, local off wins", async (t) => {
  await serveFixture(t);
  const done = fauxAssistantMessage([fauxText("ok")]);
  const server = await testServer(
    { plugins: [root, TEST_MODEL_PROVIDER] },
    ctx,
  );
  t.after(async () => {
    await server.close(ctx);
  });
  const h = await testHarness(server, { plugins: [root] }, ctx);
  try {
    const principal = await owner(server, ctx);
    async function privacy(value: boolean) {
      await server.host.root(
        async (c) => {
          const w = await c.get(Workspace, { workspace: h.workspace });
          await w.setPrivate!({ private: value }, c);
        },
        ctx,
        { principal },
      );
    }
    async function expectHealth(expected: boolean) {
      h.respond([fauxAssistantMessage([fauxText("ok")])]);
      await h.ask("check", ctx);
      assert.equal(
        JSON.stringify([...h.sections()]).includes(
          "Only on a personal health request",
        ),
        expected,
      );
    }
    await privacy(true);
    await expectHealth(true);
    await privacy(false);
    await expectHealth(true);
    h.respond([
      fauxAssistantMessage(
        [
          fauxToolCall("codemode", {
            code: 'return await tools.raccoon__health__tools__read({table:"sleep",start:"2026-03-29",days:1})',
          }),
        ],
        { stopReason: "toolUse" },
      ),
      done,
    ]);
    await h.ask("How was my sleep?", ctx);
    assert.match(h.results().at(-1)!.text, /unclassified_min/i);
    const visitor = await person(
      server,
      { name: "Visitor", in: [h.workspace], role: "viewer" },
      ctx,
    );
    await expectHealth(false);
    await privacy(true);
    await expectHealth(false);
    await server.host.root(
      async (c) => {
        const w = await c.get(Workspace, { workspace: h.workspace });
        await w.unsetRole!(
          { party: { kind: "person", person: visitor.person } },
          c,
        );
      },
      ctx,
      { principal },
    );
    await privacy(true);
    await expectHealth(true);
    const id = await server.host.root(
      async (c) => {
        const w = await c.get(Workspace, { workspace: h.workspace });
        return (
          await w.makeThing!(
            {
              name: "Health",
              kind: Health.name,
              input: { disabled: ["manage", "analyze"] },
            },
            c,
          )
        ).thing;
      },
      ctx,
      { principal },
    );
    await h.held(id, (held) => held.granted.has("use"), ctx);
    await expectHealth(false);
  } finally {
    await h.close(ctx);
  }
});
