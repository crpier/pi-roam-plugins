import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { reader } from "../plugin/read.ts";

test("terminal errors stay distinct from empty measurements; a failed check cannot stall the queue", async (t) => {
  const path = process.cwd() + "/errors.sock";
  let calls = 0;
  const server = createServer((s) => {
    calls++;
    s.once("data", () =>
      s.end(
        calls === 1
          ? "x".repeat(24001)
          : calls === 2
            ? "{}"
            : calls === 3
              ? '{"error":"Invalid range"}'
              : '{"rows":[]}',
      ),
    );
  });
  await new Promise<void>((r) => server.listen(path, r));
  t.after(() => server.close());
  const query = reader(path),
    auth = async () => {};
  const first = query({}, auth);
  const denied = assert.rejects(
    query({}, async () => {
      throw Error("disabled");
    }),
    /disabled/,
  );
  const rest = Promise.all([query({}, auth), query({}, auth), query({}, auth)]);
  assert.match(JSON.parse(await first).error, /too large/);
  await denied;
  const [invalid, declined, empty] = (await rest).map((s) => JSON.parse(s));
  assert.match(invalid.error, /Invalid response/);
  assert.equal(declined.error, "Invalid range");
  assert.deepEqual(empty, { rows: [] });
  assert.equal(calls, 4);
});
test("refused socket stops retrying and never claims there were zero records", async () => {
  let checks = 0;
  const result = await reader(process.cwd() + "/absent.sock")({}, async () => {
    checks++;
  });
  assert.equal(checks, 4);
  assert.match(JSON.parse(result).error, /busy or unavailable/);
});
