import { test } from "node:test";
import assert from "node:assert/strict";
import { Control } from "../control.ts";
import type { Message, Thread } from "../dispatcher.ts";
import { roamFeed } from "../roam.ts";

function fixture() {
  const threads: Thread[] = [
    { id: "a", title: "Build frontend", status: "idle" },
    { id: "b", title: "Build backend", status: "busy" },
  ];
  const messages: Message[] = [
    { id: 1, role: "assistant", text: "Hi" },
    { id: 2, role: "user", text: "Next" },
  ];
  const sent: string[] = [];
  const c = new Control({
    thread: () => threads.find((t) => t.id === "a"),
    log() {},
    confirm: async () => true,
    channel: async () => ({
      history: async () => messages,
      submit: async () => {
        sent.push("send");
      },
      stop: async () => {
        sent.push("stop");
      },
    }),
  });
  const run = async (name: string, args: object = {}) =>
    c.execute({
      name,
      call_id: crypto.randomUUID(),
      arguments: JSON.stringify(args),
    }) as Promise<any>;
  return { c, run, messages, sent, threads };
}

test("no cross-session tools, stale targeting arguments cannot redirect even a local write", async () => {
  const { run, sent } = fixture();
  assert.deepEqual(await run("get_session_status"), {
    title: "Build frontend",
    status: "idle",
  });
  for (const name of [
    "search_threads",
    "create_thread",
    "open_thread",
    "get_active_agents",
    "send_message",
  ])
    await assert.rejects(run(name));
  for (const id of ["b", "viewed", "it", "default", null])
    for (const name of [
      "get_conversation",
      "ask_session_agent",
      "send_request",
      "end_call",
      "interrupt_thread",
      "get_session_status",
    ])
      assert.ok(
        (await run(name, name === "send_request" ? { id, text: "go" } : { id }))
          .error,
      );
  assert.deepEqual(sent, []);
  await run("send_request", { text: "go" });
  await run("interrupt_thread");
  assert.deepEqual(sent, ["send", "stop"]);
});
test("startup gives recent context, without reading aloud, duplicating work or advancing a read cursor", async () => {
  const { c, run, sent, messages } = fixture();
  await run("get_conversation", { verbatim: true });
  const seed = JSON.parse(await c.startup());
  assert.deepEqual(
    seed.messages.map((m: Message) => [m.role, m.text]),
    [
      ["assistant", "Hi"],
      ["user", "Next"],
    ],
  );
  assert.deepEqual(sent, []);
  assert.equal((await run("continue_reading")).messages[0].text, "Next");
  messages.push({ id: 3, role: "assistant", text: "Fresh" });
  assert.match(await c.startup(), /Fresh/);
  assert.deepEqual(
    (await run("get_recent_changes")).messages.map((m: Message) => m.text),
    ["Fresh"],
  );
});
test("context limits, marker removal, empty conversation and stale read", async () => {
  const { c, messages, threads } = fixture();
  messages.length = 0;
  assert.deepEqual(JSON.parse(await c.startup()).messages, []);
  for (let id = 1; id <= 12; id++)
    messages.push({
      id,
      role: "user",
      text: `[Voice request ${crypto.randomUUID()}] prompt-${id}`,
    });
  const seed = await c.startup();
  assert.doesNotMatch(seed, /Voice request|backend|prompt-4/);
  assert.equal(JSON.parse(seed).messages.length, 8);
  for (const m of messages) m.text = "a".repeat(1399) + "🚀";
  const long = await c.startup();
  assert.ok(long.length <= 5000);
  assert.ok(
    JSON.parse(long).messages.every(
      (m: any) => m.truncated && m.text.length === 1399,
    ),
  );
  const stale = c.startup();
  threads.shift();
  await assert.rejects(stale);
});
test("Last reply differs from last message, incremental reads track the current conversation", async () => {
  const { run, messages } = fixture();
  assert.equal((await run("get_last_reply")).messages[0].text, "Hi");
  assert.equal((await run("get_last_message")).messages[0].text, "Next");
  assert.equal((await run("get_recent_changes")).firstCheck, true);
  messages.push({ id: 3, role: "assistant", text: "Done" });
  assert.equal((await run("get_recent_changes")).messages.length, 1);
  assert.equal((await run("get_recent_changes")).messages.length, 0);
});
test("Read cursor respects surrogate pairs, snapshot, repeat, end and access removal", async () => {
  const { run, messages, threads } = fixture();
  messages[0].text = "a".repeat(3999) + "🚀end";
  const first = await run("get_conversation", { verbatim: true });
  assert.equal(first.messages[0].text.length, 3999);
  messages.push({ id: 3, role: "assistant", text: "later" });
  const second = await run("continue_reading");
  assert.equal(second.thread.id, "a");
  assert.equal(second.messages[0].text, "🚀end");
  assert.deepEqual(await run("repeat_reading"), second);
  assert.equal((await run("continue_reading")).messages[0].text, "Next");
  assert.equal((await run("continue_reading")).end, true);
  threads.shift();
  await assert.rejects(run("repeat_reading"));
});
test("Last reply looks beyond a full page of user entries", async () => {
  const reader = {
    entries: async ({ maxEntry = 41 }: { maxEntry?: number }) => ({
      more: maxEntry > 1,
      items:
        maxEntry > 1
          ? Array.from({ length: 40 }, (_, i) => ({
              id: i + 2,
              data: { author: { kind: "person" } },
              model: [
                {
                  role: "user",
                  content: [
                    { type: "text", text: "<sender/>" },
                    { type: "text", text: "question" },
                  ],
                },
              ],
            }))
          : [
              {
                id: 1,
                model: [
                  {
                    role: "assistant",
                    stopReason: "stop",
                    content: [{ type: "text", text: "answer" }],
                  },
                ],
              },
            ],
    }),
  };
  const feed = roamFeed({ can: { read: reader } } as never, {} as never);
  assert.equal((await feed.history({ needReply: true }))[0].text, "answer");
});
