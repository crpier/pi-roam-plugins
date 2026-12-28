import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, cp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import {
  testHarness,
  testServer,
  owner,
  TEST_MODEL_PROVIDER,
} from "@earendil-works/pi-roam/v1/testing";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-roam/v1/worker";
import { randomUUID } from "node:crypto";
import { setup } from "./contract.ts";
import { feeds, feedFor, summarize } from "./feeds.ts";
test("closed set of feed views and bounded summaries", () => {
  assert.equal(feedFor("issues"), undefined);
  assert.equal(feedFor("timeline").id, "status");
  assert.equal(feedFor("items").id, "catalog");
  assert.equal(feedFor("video").id, "likes_status");
  for (const feed of feeds) {
    assert.equal(summarize(feed, "bad data").state, "Unavailable");
    assert.equal(
      summarize(feed, JSON.stringify({ error: feed.empty })).state,
      "No import yet",
    );
    const row = Object.fromEntries(
      Object.keys(feed.counts).map((key) => [key, 2]),
    );
    const t = "2026-03-01T10:00:00Z";
    for (const [phase, stale, state] of [
      ["ready", true, "Stale"],
      ["ready", false, "Current"],
      ["pending", true, "Import pending"],
      ["reauthorize", true, "Reconnect required"],
      ["unexpected", false, "Needs attention"],
    ]) {
      const status = summarize(
        feed,
        JSON.stringify({
          coverage: { phase, stale, through: t, as_of: t },
          rows: [{ ...row, title: "private sample" }],
        }),
      );
      assert.equal(status.state, state);
      assert.doesNotMatch(JSON.stringify(status), /private sample/);
    }
  }
});
test("standalone YouTube: owner feed permissions, activity privacy and scheduled denial", async () => {
  const dir = await mkdtemp(join(tmpdir(), "youtube-plugin-"));
  let server, h;
  try {
    await cp(import.meta.dirname, dir, {
      recursive: true,
      filter: (f) => !f.endsWith("node_modules") && !f.endsWith(".mjs"),
    });
    await writeFile(
      join(dir, "read.ts"),
      `export function reader(){return async ({view},check)=>{await check();return JSON.stringify(view==='likes'?{rows:[{title:'fixture-only'}]}:{coverage:{phase:'pending',issue:'private'},rows:[]})}}`,
    );
    server = await testServer({ plugins: [dir, TEST_MODEL_PROVIDER] }, ctx);
    const me = await owner(server, ctx);
    const client = await server.client(me, ctx);
    h = await testHarness(server, { plugins: [dir] }, ctx);
    await client.root(async (c) => {
      const api = await c.get(setup, {});
      const initial = await api.status({}, c);
      assert.doesNotMatch(initial, /private|fixture-only/);
      assert.equal(JSON.parse(initial).length, 3);
      async function ask(scheduled = false) {
        h.respond([
          fauxAssistantMessage(
            [
              fauxToolCall("codemode", {
                code: `return await tools.raccoon__youtube__tools__read({view:'likes',q:'private search'})`,
              }),
            ],
            { stopReason: "toolUse" },
          ),
          fauxAssistantMessage("Done"),
        ]);
        if (scheduled) {
          const session = await h.harness(ctx);
          const id = await session.submit(
            undefined,
            {
              author: {
                kind: "plugin",
                plugin: "crpier.scheduler",
                name: "Scheduler",
              },
              text: `owner: ${me.person}\nquery`,
              requestId: randomUUID(),
            },
            ctx,
          );
          await (await session.durable.submission(id, ctx)).wait(ctx);
        } else await h.ask("likes", ctx);
        return h.results().at(-1).text;
      }
      assert.match(await ask(), /fixture-only/);
      assert.doesNotMatch(await ask(true), /fixture-only/);
      const deny = { feed: "likes_status", mode: "deny", revision: "initial" };
      const disabled = JSON.parse(await api.access(deny, c));
      assert.equal(disabled.enabled, false);
      await assert.rejects(api.access({ ...deny, mode: "allow" }, c));
      assert.doesNotMatch(await ask(), /fixture-only/);
      assert.deepEqual(
        JSON.parse(await api.status({}, c)).map((row) => row.enabled),
        [true, true, false],
      );
      const log = await api.activity({}, c);
      assert.doesNotMatch(log, /private search|fixture-only/);
      assert.deepEqual(
        JSON.parse(log).map((l) => l.outcome),
        ["permission_denied", "completed"],
      );
      await api.access(
        { ...deny, mode: "allow", revision: disabled.revision },
        c,
      );
      assert.match(await ask(), /fixture-only/);
    }, ctx);
  } finally {
    await h?.close(ctx);
    await server?.close(ctx);
    await rm(dir, { recursive: true, force: true });
  }
});
import { syncStatus } from "./feeds.ts";
test("panel navigation shares only in-flight aggregate projections", async () => {
  const calls = [];
  const status = syncStatus(async ({ view }) => {
    calls.push(view);
    return "{}";
  });
  const a = status();
  assert.equal(status(), a);
  await a;
  assert.deepEqual(calls, ["status", "catalog", "likes_status"]);
  await status();
  assert.equal(calls.length, 6);
});
