import { test } from "node:test";
import assert from "node:assert/strict";
import { recovery } from "../recovery.ts";
import { notifications, batch } from "../announcements.ts";
import { onEntry } from "../subscriptions.ts";
import { Control } from "../control.ts";
import type { Message } from "../dispatcher.ts";
import { setImmediate as tick } from "node:timers/promises";
test("brief disconnect recovers without new session, persistent failure replaces once, hangup cancels grace", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const actions: string[] = [];
  const fixture = () =>
    recovery({
      waiting: () => actions.push("wait"),
      resumed: () => actions.push("ok"),
      replace: () => actions.push("retry"),
      exhausted: () => actions.push("end"),
    });
  const r = fixture();
  r.state("disconnected");
  t.mock.timers.tick(4500);
  r.state("connected");
  t.mock.timers.tick(1000);
  assert.deepEqual(actions, ["wait", "ok"]);
  r.state("disconnected");
  r.state("disconnected");
  t.mock.timers.tick(5000);
  r.state("failed");
  r.lost();
  assert.deepEqual(actions, ["wait", "ok", "wait", "retry", "end"]);
  const next = fixture();
  next.state("disconnected");
  next.stop();
  t.mock.timers.tick(9000);
  next.lost();
  assert.equal(actions.at(-1), "wait");
});
test("view notifications ignore token deltas and coalesce concurrent completions; polling recovers missed events", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  let checks = 0;
  const q = notifications(async () => {
    checks++;
    return false;
  });
  const change = onEntry(q.notify);
  const add = (id: number) => change({ entries: [{ id }] });
  add(1);
  t.mock.timers.tick(0);
  await tick();
  add(1);
  t.mock.timers.tick(500);
  assert.equal(checks, 1);
  add(2);
  add(3);
  t.mock.timers.tick(200);
  await tick();
  assert.equal(checks, 2);
  t.mock.timers.tick(12000);
  t.mock.timers.tick(200);
  await tick();
  assert.equal(checks, 3);
  q.close();
  add(4);
  t.mock.timers.tick(13000);
  assert.equal(checks, 3);
});
test("priority favors approvals, failures and completed work ahead of progress; batch fits speech budget", () => {
  const result = batch(
    ["Progress: more", "Done", "Build failed", "Needs approval"].map(
      (text, index) => ({
        thread: { id: String(index), title: "Agent" },
        messageId: 1,
        text,
      }),
    ),
  );
  assert.deepEqual(
    result.items.map((x) => x.text),
    ["Needs approval", "Build failed", "Done"],
  );
  assert.ok(result.text.length <= 350);
});
test("deferred replies survive a busy floor, group once and never resubmit a replayed send", async () => {
  const threads = ["A", "B"].map((id) => ({ id, title: id }));
  const history = new Map<string, Message[]>();
  let sends = 0;
  const c = new Control({
    threads: () => threads,
    current: () => undefined,
    open() {},
    log() {},
    create: async () => "",
    confirm: async () => true,
    channel: async (id) => ({
      stop: async () => {},
      submit: async (text) => {
        sends++;
        history.set(id, [
          { id: 1, role: "user", text },
          { id: 2, role: "assistant", text: "Finished " + id },
        ]);
      },
      history: async () => history.get(id) ?? [],
    }),
  });
  for (const id of ["A", "B", "B"])
    await c.execute({
      call_id: id,
      name: "send_request",
      arguments: JSON.stringify({ id, text: "task" }),
    });
  assert.equal(sends, 2);
  assert.equal(await c.check(() => false), true);
  const heard: string[] = [];
  for (let i = 0; i < 3; i++)
    await c.check((_, text) => {
      heard.push(text);
      return true;
    });
  assert.equal(heard.length, 1);
  assert.match(heard[0], /Finished A/);
  assert.match(heard[0], /Finished B/);
  c.close();
});
