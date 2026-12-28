import { test } from "node:test";
import assert from "node:assert/strict";
import { execute, completeLimit } from "./provider.ts";
const url = "fixture0001";
const segments = Array.from({ length: 739 }, (_, i) => ({
  offset: i * 2000,
  text: `caption-${i}`,
  duration: 2000,
  lang: "en",
}));
function fixture(state = "ready", items = segments) {
  let value = JSON.stringify({
    segments: items,
    lang: "en",
    fetchedAt: 123,
    availableLangs: ["en"],
  });
  const cache = async (source, expect, next, data) => {
    assert.equal(source, "https://www.youtube.com/watch?v=" + url);
    if (state === expect) {
      state = next;
      value = data;
    }
    return { state, value };
  };
  return async (input) =>
    JSON.parse(
      await execute(
        { url, ...input },
        "synthetic",
        new AbortController().signal,
        cache,
      ),
    );
}
test("complete returns all 739 segments in order and ordinary paging remains compatible", async () => {
  const read = fixture();
  const result = await read({ complete: true, cacheOnly: true });
  assert.equal(result.total, 739);
  assert.equal(result.next, null);
  assert.equal(result.cached, true);
  assert.equal(result.blocks.at(-1).offset, 1460000);
  assert.equal(
    result.blocks.map((b) => b.text).join(" "),
    segments.map((s) => s.text).join(" "),
  );
  assert.equal((await read({})).next, 80);
  const pages = await Promise.all(
    Array.from({ length: 9 }, (_, i) =>
      read({ cursor: 80 * (i + 1), cacheOnly: true }),
    ),
  );
  assert.deepEqual(
    pages.flatMap((p) => p.segments.map((s) => s.index)),
    segments.slice(80).map((_, i) => 80 + i),
  );
  for (const opt of [{ find: "caption" }, { cursor: 80 }])
    assert.equal(
      (await read({ ...opt, complete: true })).error,
      "invalid_request",
    );
});
test("cache-only cannot claim, poll or fetch even at cursor zero", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw Error();
  });
  for (const state of [
    "",
    "poll",
    "uncertain",
    "failed",
    "submitting:another",
  ]) {
    const read = fixture(state);
    for (const complete of [true, false])
      assert.equal(
        (await read({ cacheOnly: true, complete })).status,
        "not_cached",
      );
  }
  assert.equal(fetch.mock.callCount(), 0);
});
test("oversize including escaping never returns partial blocks or requires another charge", async (t) => {
  const items = segments.map((s) => ({ ...s, text: '"'.repeat(100) }));
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ content: items }),
  );
  const read = fixture("");
  const [result, competing] = await Promise.all([
    read({ complete: true }),
    read({ complete: true }),
  ]);
  assert.equal(competing.status, "pending");
  assert.equal(result.status, "too_large");
  assert.ok(!result.blocks);
  assert.ok(JSON.stringify(result).length < completeLimit);
  let cursor = 0,
    count = 0;
  do {
    const page = await read({ cursor, cacheOnly: true });
    assert.equal(page.cached, true);
    count += page.segments.length;
    cursor = page.next;
  } while (cursor !== null);
  assert.equal(count, 739);
  assert.equal(fetch.mock.callCount(), 1);
});
test("an ambiguous submission remains blocked across complete and paged reads", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw Error("lost response");
  });
  const read = fixture("");
  await read({ complete: true });
  assert.match((await read({})).error, /unconfirmed/);
  assert.equal(fetch.mock.callCount(), 1);
});
test("poll-only never claims; revoked grant stops before lookup; saved job is resumed without resubmitting", async (t) => {
  let state = "",
    value = "",
    writes = 0;
  const cache = async (_, expected, next, data) => {
    if (expected === state) {
      writes++;
      value = data;
      state = next;
    }
    return { state, value };
  };
  const read = async (opts, allowed = true) =>
    JSON.parse(
      await execute(
        { url, ...opts },
        "fixture",
        new AbortController().signal,
        cache,
        async () => allowed,
      ),
    );
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ status: "completed", result: { content: "ok" } }),
  );
  assert.equal((await read({}, false)).status, "permission_denied");
  assert.ok((await read({ pollOnly: true })).error);
  assert.equal(writes, 0);
  assert.equal(fetch.mock.callCount(), 0);
  state = "poll";
  value = "fixture-job";
  assert.equal((await read({ cacheOnly: true })).jobSaved, true);
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal((await read({ pollOnly: true })).status, "ready");
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(
    fetch.mock.calls[0].arguments[0],
    "https://api.supadata.ai/v1/transcript/fixture-job",
  );
});
import { availability } from "./provider.ts";
test("index availability uses only presence reads, never exposes text or polls", async (t) => {
  const network = t.mock.method(globalThis, "fetch", async () => {
    throw Error();
  });
  let reads = 0;
  const check = async (ids) =>
    JSON.parse(
      await availability(
        ids,
        new AbortController().signal,
        async (source, expect, state, value) => {
          assert.deepEqual([expect, state, value], ["presence", "", ""]);
          reads++;
          return {
            state: source.endsWith("fixture0001") ? "ready" : "poll",
            value: "private",
          };
        },
      ),
    );
  assert.deepEqual(await check(["fixture0001", "another0001"]), {
    status: "ready",
    states: ["ready", "not_ready"],
  });
  for (const ids of [[], ["broken"], Array(11).fill("fixture0001")])
    assert.equal((await check(ids)).status, "invalid_request");
  assert.equal(reads, 2);
  assert.equal(network.mock.callCount(), 0);
});
