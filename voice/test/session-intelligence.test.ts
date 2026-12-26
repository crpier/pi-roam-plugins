import { test } from "node:test";
import assert from "node:assert/strict";
import { Control } from "../control.ts";
import type { Message, Thread } from "../dispatcher.ts";
import { roamFeed } from "../roam.ts";

function fixture(groupsReady = true) {
  const threads: Thread[] = [
    { id: "a", title: "Build frontend", status: "idle" },
    { id: "b", title: "Build backend", status: "busy" },
  ];
  const messages: Message[] = [
    { id: 1, role: "assistant", text: "Hi" },
    { id: 2, role: "user", text: "Next" },
  ];
  const sent: string[] = [];
  const c = new Control(
    {
      threads: () => threads,
      groupsReady: () => groupsReady,
      current: () => "b",
      open() {},
      create: async () => "",
      log() {},
      confirm: async () => true,
      channel: async (id) => ({
        history: async () => messages,
        submit: async () => {
          sent.push(id);
        },
        stop: async () => {
          sent.push("stop " + id);
        },
      }),
    },
    "a",
  );
  const run = async (name: string, args: object = {}) =>
    c.execute({
      name,
      call_id: crypto.randomUUID(),
      arguments: JSON.stringify(args),
    }) as Promise<any>;
  return { run, messages, sent, threads };
}

test("Refs follow explicit session, not navigation; ambiguous names clear write target", async () => {
  const { run, sent } = fixture();
  assert.equal((await run("get_session_status")).id, "a");
  assert.equal((await run("get_session_status", { id: "viewed" })).id, "b");
  assert.deepEqual(
    (await run("get_active_agents")).map((t: { id: string }) => t.id),
    ["b"],
  );
  await run("send_request", { id: "it", text: "go" });
  await run("search_threads", { query: "frontend" });
  await run("interrupt_thread", { id: "last" });
  await run("search_threads", { query: "build" });
  assert.ok((await run("send_request", { id: "it", text: "go" })).error);
  assert.deepEqual(sent, ["b", "stop a"]);
});
test("Last reply differs from last message, incremental reads track each session separately", async () => {
  const { run, messages } = fixture();
  assert.equal((await run("get_last_reply")).messages[0].text, "Hi");
  assert.equal((await run("get_last_message")).messages[0].text, "Next");
  assert.equal((await run("get_recent_changes")).firstCheck, true);
  messages.push({ id: 3, role: "assistant", text: "Done" });
  assert.equal((await run("get_recent_changes", { id: "b" })).firstCheck, true);
  assert.equal((await run("get_recent_changes")).messages.length, 1);
  assert.equal((await run("get_recent_changes")).messages.length, 0);
});
test("Read cursor respects surrogate pairs, snapshot, repeat, end and access removal", async () => {
  const { run, messages, threads } = fixture();
  messages[0].text = "a".repeat(3999) + "🚀end";
  const first = await run("get_conversation", { verbatim: true });
  assert.equal(first.messages[0].text.length, 3999);
  messages.push({ id: 3, role: "assistant", text: "later" });
  await run("get_session_status", { id: "b" });
  const second = await run("continue_reading");
  assert.equal(second.thread.id, "a");
  assert.equal(second.messages[0].text, "🚀end");
  assert.deepEqual(await run("repeat_reading"), second);
  assert.equal((await run("continue_reading")).messages[0].text, "Next");
  assert.equal((await run("continue_reading")).end, true);
  threads.shift();
  assert.ok((await run("repeat_reading")).error);
});
test("Last reply looks beyond a full page of user entries", async () => {
  const reader = {
    entries: async ({ maxEntry = 41 }: { maxEntry?: number }) => ({
      more: maxEntry > 1,
      items:
        maxEntry > 1
          ? Array.from({ length: 40 }, (_, i) => ({
              id: i + 2,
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

test("effective group and execution status stay independent, including busy pinned sessions", async () => {
  const { run, threads, sent } = fixture();
  threads[0].group = "settled";
  threads[1].group = "pinned";
  const status = await run("get_session_status");
  assert.equal(status.status, "idle");
  assert.equal(status.group, "settled");
  assert.equal((await run("get_active_agents"))[0].group, "pinned");
  const result = await run("search_threads", { query: "build", group: "Settled" });
  assert.deepEqual(result.map((t: Thread) => t.id), ["a"]);
  threads[0].group = "inbox";
  assert.deepEqual(await run("search_threads", { group: "settled" }), []);
  assert.equal((await run("get_session_status")).group, "inbox");
  assert.deepEqual(sent, []);
});

test("group filtering precedes paging and combines with title search", async () => {
  const { run, threads } = fixture();
  for (const group of ["inbox", "settled"] as const)
    for (let i = 0; i < 31; i++) threads.push({ id: group + i, title: "Project", group });
  assert.equal((await run("search_threads", { group: "settled" })).length, 30);
  const next = await run("search_threads", { group: "settled", offset: 30 });
  assert.deepEqual(next.map((t: Thread) => t.id), ["settled30"]);
  assert.deepEqual(await run("search_threads", { group: "settled", query: "build" }), []);
  assert.ok((await run("search_threads", { group: "idle" })).error);
});

test("missing Threads or loading groups never imply no matches; ordinary status still works", async () => {
  const { run } = fixture(false);
  assert.equal((await run("get_session_status")).group, null);
  assert.equal((await run("search_threads"))[0].status, "idle");
  assert.match((await run("search_threads", { group: "settled" })).error, /unavailable/);
});
