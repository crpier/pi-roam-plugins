import { test } from "node:test";
import assert from "node:assert/strict";
import { Dispatcher, type Message } from "../dispatcher.ts";
import { message, roamFeed } from "../roam.ts";
function setup() {
  const threads = [
    { id: "a", title: "Fix UI" },
    { id: "b", title: "Fix database" },
  ];
  const log: Record<string, Message[]> = { a: [], b: [] };
  const dispatcher = new Dispatcher(
    () => threads,
    (id) => ({
      history: async () => log[id],
      submit: async (text) => {
        log[id].push({ id: log[id].length + 1, role: "user", text });
      },
    }),
  );
  return { dispatcher, log, threads };
}
test("ambiguous and out-of-scope targets do not dispatch", async () => {
  const { dispatcher: d, threads } = setup();
  assert.throws(() => d.resolve("fix"));
  assert.equal(d.resolve("database fix").id, "b");
  threads.pop();
  await assert.rejects(d.send("b", "test", "queue", "1"));
});
test("parallel tool retries send once; conflicting retries fail", async () => {
  const { dispatcher: d, log } = setup();
  await Promise.all([1, 2].map(() => d.send("a", "go", "steer", "event")));
  assert.equal(log.a.length, 1);
  await assert.rejects(d.send("b", "go", "steer", "event"));
});
test("only announce the requested thread, once heard", async () => {
  const { dispatcher: d, log } = setup();
  log.a.push({ id: 1, role: "assistant", text: "old" });
  await d.send("a", "test", "queue", "1");
  assert.deepEqual(await d.replies("a"), []);
  log.a.push({ id: 3, role: "assistant", text: "done" });
  assert.deepEqual(await d.replies("b"), []);
  assert.equal((await d.replies("a"))[0].text, "done");
  const read = await d.read("a");
  d.markHeard("a", read.messages.at(-1)!.id);
  assert.deepEqual(await d.replies("a"), []);
});
test("subagent reports stay out of voice history and preserve one announcement", async () => {
  const { dispatcher: d, log } = setup();
  await d.send("a", "research", "queue", "1");
  for (const id of [2, 3]) {
    log.a.push(...message({
      id,
      data: { author: { kind: "subagent" } },
      model: [{ role: "user", content: [
        { type: "text", text: '<sender kind="subagent"/>' },
        { type: "text", text: "internal report" },
      ] }],
    }));
    assert.equal(log.a.length, 1);
    assert.deepEqual(await d.replies("a"), []);
  }
  log.a.push({ id: 4, role: "assistant", text: "done" });
  assert.deepEqual((await d.replies("a")).map((r) => r.messageId), [4]);
  d.markHeard("a", 4);
  assert.deepEqual(await d.replies("a"), []);
});
test("do not attribute an unrelated follow-up to voice", async () => {
  const { dispatcher: d, log } = setup();
  await d.send("a", "test", "queue", "1");
  log.a.push(
    { id: 2, role: "user", text: "other" },
    { id: 3, role: "assistant", text: "other answer" },
  );
  assert.deepEqual(await d.replies("a"), []);
});
test("drop metadata, tools and reasoning", () => {
  const text = (text: string) => ({ type: "text", text });
  assert.equal(
    message({
      id: 1,
      model: [
        {
          role: "user",
          content: [
            text("<sender/>"),
            text("hello"),
            text("private expansion"),
          ],
        },
      ],
    })[0].text,
    "hello",
  );
  assert.equal(
    message({
      id: 2,
      model: [
        {
          role: "assistant",
          stopReason: "stop",
          content: [{ type: "thinking", thinking: "secret" }, text("ok")],
        },
      ],
    })[0].text,
    "ok",
  );
  assert.deepEqual(
    message({
      id: 3,
      model: [{ role: "toolResult", content: [text("secret")] }],
    }),
    [],
  );
});
test("Pi adapter maps queue to followUp and enforces send access", async () => {
  const sent: unknown[] = [];
  const feed = roamFeed(
    {
      can: { send: { submit: (value: unknown) => sent.push(value) } },
    } as never,
    {} as never,
  );
  await feed.submit("hi", "queue", "x");
  assert.deepEqual(sent, [
    { parts: ["hi"], to: "agent", whenBusy: "followUp", requestId: "x" },
  ]);
  await assert.rejects(
    roamFeed({ can: {} } as never, {} as never).submit("hi", "steer", "x"),
  );
});
