import { test } from "node:test";
import assert from "node:assert/strict";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import {
  testServer,
  owner,
  person,
  testHarness,
  TEST_MODEL_PROVIDER,
} from "@earendil-works/pi-roam/v1/testing";
import { Broker, History } from "../contract.ts";
import { capture, parse } from "../history.ts";
const uuid = () => crypto.randomUUID();
test("captions survive display truncation; retries, task references and termination stay ordered", async () => {
  const rows: string[] = [];
  let warnings = 0;
  const origin = uuid(),
    trace = uuid(),
    request = uuid();
  const record = capture(
    trace,
    origin,
    async (s) => {
      rows.push(s);
      return rows.length !== 1;
    },
    () => warnings++,
  );
  record.caption("You", "a".repeat(3500));
  record.caption("You", "b");
  record.caption("Pi", "c");
  record.task(origin, request);
  await record.end(true);
  record.caption("Pi", "late");
  assert.equal(rows.length, 3);
  assert.equal(rows[0], rows[1]);
  const doc = parse(rows[2]!);
  assert.equal(doc.state, "interrupted");
  assert.equal(doc.lines[0]!.text.length, 3501);
  assert.equal(doc.lines[1]!.text, "c");
  assert.equal(doc.tasks[0]!.request, request);
  assert.equal(warnings, 0);
});
test("oversize and unavailable storage warn; empty calls are not stored", async () => {
  let warnings = 0,
    writes = 0;
  const call = capture(
    uuid(),
    "",
    async () => {
      writes++;
      return false;
    },
    () => warnings++,
  );
  await call.flush();
  assert.equal(writes, 0);
  call.caption("You", "first");
  call.caption("You", "y".repeat(180000));
  await call.end();
  assert.equal(warnings, 2);
  assert.equal(writes, 2);
});
test(
  "owner-only search, restart, permission changes and tombstones",
  { timeout: 45000 },
  async () => {
    let server = await testServer(
      { plugins: [process.cwd(), TEST_MODEL_PROVIDER] },
      ctx,
    );
    try {
      const me = await owner(server, ctx);
      const h = await testHarness(server, { plugins: [] }, ctx);
      const workspace = h.workspace;
      const id = "1798000000000:" + uuid();
      const base = {
        origin: workspace,
        id,
        lines: [{ role: "You", at: 10, text: "Synthetic example" }],
        tasks: [],
        revision: 1,
        state: "partial",
      };
      const snapshot = JSON.stringify(base);
      const client = await server.client(me, ctx);
      await client.root(async (c) => {
        const api = await c.get(History, {});
        assert.equal(await api.save({ snapshot }, c), true);
        assert.equal(await api.save({ snapshot }, c), true);
        assert.equal(await api.review({ workspace, id }, c), true);
        assert.equal(
          await api.save(
            {
              snapshot: JSON.stringify({
                ...base,
                revision: 2,
                state: "ended",
              }),
            },
            c,
          ),
          true,
        );
        assert.equal(await api.save({ snapshot }, c), false);
      }, ctx);
      const guest = await server.client(
        await person(
          server,
          { name: "Guest", in: [workspace], role: "viewer" },
          ctx,
        ),
        ctx,
      );
      await assert.rejects(
        guest.root(
          async (c) => (await c.get(History, {})).read({ id }, c),
          ctx,
        ),
      );
      await client.root(
        async (c) =>
          assert.equal(
            await (await c.get(History, {})).review({ workspace, id }, c),
            false,
          ),
        ctx,
      );
      await client.root(async (c) => {
        const broker = await c.get(Broker, {});
        assert.equal(await broker.privateSession({ workspace }, c), false);
        const refusal = await broker.connect(
          {
            workspace,
            context: "{}",
            recovered: false,
            sdp: "invalid",
            engine: "live",
            model: "fake",
            voice: "marin",
          },
          c,
        );
        assert.match(refusal.error, /owner-only/);
      }, ctx);
      await h.close(ctx);
      server = await server.restart(ctx);
      const next = await server.client(me, ctx);
      await next.root(async (c) => {
        const api = await c.get(History, {});
        assert.equal(parse(await api.read({ id }, c)).state, "ended");
        const page = JSON.parse(
          await api.find({ q: "EXAMPLE", before: "" }, c),
        );
        assert.equal(page.hits[0].id, id);
        assert.equal(await api.remove({ id }, c), true);
        assert.equal(await api.read({ id }, c), "");
        assert.equal(await api.save({ snapshot }, c), false);
        assert.equal(
          JSON.parse(await api.find({ q: "", before: "" }, c)).hits.length,
          0,
        );
      }, ctx);
      assert.deepEqual(server.errors, []);
    } finally {
      await server.close(ctx);
    }
  },
);
