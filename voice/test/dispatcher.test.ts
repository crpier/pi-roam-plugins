import { test } from "node:test";
import assert from "node:assert/strict";
import { Dispatcher, type Message } from "../dispatcher.ts";
import { message, roamFeed } from "../roam.ts";
function setup() {
  const log: Message[] = [];
  const dispatcher = new Dispatcher(() => ({ id: "a", title: "Fix UI" }), {
    history: async () => log,
    submit: async (text) => {
      log.push({ id: log.length + 1, role: "user", text });
    },
  });
  return { dispatcher, log };
}
test("parallel tool retries send once; conflicting retries fail", async () => {
  const { dispatcher: d, log } = setup();
  await Promise.all([1, 2].map(() => d.send("go", "steer", "event")));
  assert.equal(log.length, 1);
  await assert.rejects(d.send("different", "steer", "event"));
});
test("only announce the requested thread, once heard", async () => {
  const { dispatcher: d, log } = setup();
  log.push({ id: 1, role: "assistant", text: "old" });
  await d.send("test", "queue", "1");
  assert.deepEqual(await d.replies(), []);
  log.push({ id: 3, role: "assistant", text: "done" });
  assert.equal((await d.replies())[0].text, "done");
  const read = await d.read();
  d.markHeard(read.messages.at(-1)!.id);
  assert.deepEqual(await d.replies(), []);
});
test("subagent reports stay out of voice history and preserve one announcement", async () => {
  const { dispatcher: d, log } = setup();
  await d.send("research", "queue", "1");
  for (const id of [2, 3]) {
    log.push(
      ...message({
        id,
        data: { author: { kind: "subagent" } },
        model: [
          {
            role: "user",
            content: [
              { type: "text", text: '<sender kind="subagent"/>' },
              { type: "text", text: "internal report" },
            ],
          },
        ],
      }),
    );
    assert.equal(log.length, 1);
    assert.deepEqual(await d.replies(), []);
  }
  log.push({ id: 4, role: "assistant", text: "done" });
  assert.deepEqual(
    (await d.replies()).map((r) => r.messageId),
    [4],
  );
  d.markHeard(4);
  assert.deepEqual(await d.replies(), []);
});
test("do not attribute an unrelated follow-up to voice", async () => {
  const { dispatcher: d, log } = setup();
  await d.send("test", "queue", "1");
  log.push(
    { id: 2, role: "user", text: "other" },
    { id: 3, role: "assistant", text: "other answer" },
  );
  assert.deepEqual(await d.replies(), []);
});
test("drop metadata, tools and reasoning", () => {
  const text = (text: string) => ({ type: "text", text });
  for (const kind of [
    "conversation",
    "agent",
    "plugin",
    "subagent",
    undefined,
  ]) {
    assert.deepEqual(
      message({
        id: 9,
        data: { author: { kind } },
        model: [
          { role: "user", content: [text("<sender/>"), text("internal")] },
        ],
      }),
      [],
    );
  }
  assert.equal(
    message({
      id: 1,
      data: { author: { kind: "person" } },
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
