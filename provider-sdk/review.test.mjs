import { test } from "node:test";
import assert from "node:assert/strict";
import { recent, reviewFlow } from "./review.ts";

// Synthetic inventory service. No Gmail configuration, Pi vault, or network.
function inventory() {
  const flow = reviewFlow({
    lifetime: 300000,
    operations: ["reserve", "list"],
    successStatuses: ["reserved", "listed"],
  });
  const scope = {
    person: "owner",
    workspace: "chat",
    thing: "inventory-tools",
  };
  const binding = {
    thing: "inventory-account",
    revision: "one",
    token: "fake-vault-token",
    rule: "ask",
  };
  const events = [],
    writes = [];
  const adapter = {
    scope,
    authorized: async () => true,
    lookup: async () => ({ ...binding }),
    record: async (line) => {
      events.push(line);
    },
    wait: async () => {
      throw Error("missing response");
    },
    dispatch: async (input, ref, beforeWrite) => {
      if (!(await beforeWrite()))
        return JSON.stringify({ status: "permission_denied" });
      writes.push(input);
      return JSON.stringify({
        status: "reserved",
        privateResult: "private-response",
      });
    },
  };
  const run = async (input) =>
    JSON.parse(await flow.run(JSON.stringify(input), adapter));
  const ask = async () => {
    const { ticket, status } = await run({
      op: "reserve",
      name: "private-input",
    });
    assert.equal(status, "ask");
    const { confirmation } = flow.preview(ticket, scope.person);
    adapter.wait = async () => ({
      kind: "resolved",
      answers: [{ person: scope.person, answer: { confirmation } }],
    });
    return { resume: ticket, request: "fixture" };
  };
  return { adapter, run, ask, binding, events, writes };
}

test("a second provider resumes frozen input once; activity contains only bounded metadata", async () => {
  const { run, ask, events, writes } = inventory();
  const resume = await ask();
  assert.equal(
    (await run({ ...resume, op: "list", name: "replacement" })).status,
    "reserved",
  );
  assert.equal((await run(resume)).status, "review_unavailable");
  assert.deepEqual(writes, [{ op: "reserve", name: "private-input" }]);
  assert.deepEqual(
    events.map((x) => x.outcome),
    ["requested", "unconfirmed", "completed"],
  );
  assert.equal(events.reduce(recent, []).length, 1);
  assert.doesNotMatch(
    JSON.stringify(events),
    /private-|fake-vault-token|replacement/,
  );
});
test("account, token, rule or revision changes invalidate the review", async () => {
  for (const field of ["thing", "token", "rule", "revision"]) {
    const { run, ask, binding, writes } = inventory();
    const resume = await ask();
    binding[field] = field === "rule" ? "allow" : "different";
    assert.equal((await run(resume)).status, "permission_denied");
    assert.equal(writes.length, 0);
  }
});
test("the provider gets one write check and access is rechecked at dispatch", async () => {
  for (const authorized of [false, true]) {
    const { adapter, run, binding } = inventory();
    binding.rule = "allow";
    const seen = [];
    adapter.dispatch = async (_input, _ref, check) => {
      adapter.authorized = async () => authorized;
      seen.push(await check(), await check());
      return JSON.stringify({ status: "listed" });
    };
    await run({ op: "reserve" });
    assert.deepEqual(seen, [authorized, false]);
  }
});
test("unavailable journal stops dispatch; a failure after dispatch is uncertain", async () => {
  const { adapter, run, binding, writes } = inventory();
  binding.rule = "allow";
  adapter.record = async () => {
    throw Error("offline");
  };
  assert.equal((await run({ op: "reserve" })).status, "review_unavailable");
  assert.equal(writes.length, 0);
  adapter.record = async (line) => {
    if (line.outcome !== "unconfirmed") throw Error("offline");
  };
  assert.equal((await run({ op: "reserve" })).status, "uncertain");
  assert.equal(writes.length, 1);
});
test("untrusted status and operation strings never enter history; unknown actions fail closed", async () => {
  const { adapter, run, binding, events } = inventory();
  binding.rule = "allow";
  adapter.dispatch = async () => JSON.stringify({ status: "private-error" });
  assert.equal(
    (await run({ op: "private-operation" })).status,
    "permission_denied",
  );
  await run({ op: "list" });
  assert.equal(events.at(-1).outcome, "failed");
  assert.doesNotMatch(JSON.stringify(events), /private-/);
});
test("keep newest 50 by timestamp, including replacement and out-of-order settlement", () => {
  const lines = Array.from({ length: 60 }, (_, at) => ({
    id: String(at),
    at,
  })).reduce(recent, []);
  assert.equal(lines.length, 50);
  assert.equal(lines[0].at, 59);
  assert.equal(lines.at(-1).at, 10);
  assert.deepEqual(recent(lines, { id: "1", at: 1 }), lines);
  const next = recent(lines, { id: "30", at: 61 });
  assert.equal(next[0].id, "30");
  assert.equal(next.length, 50);
});
