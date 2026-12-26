import test from "node:test";
import assert from "node:assert/strict";
import { Protocol } from "../protocol.ts";
import { exchange } from "../openai.ts";
import { Control, type Host } from "../control.ts";
import { roamFeed } from "../roam.ts";
const item = {
  type: "function_call",
  name: "search_threads",
  arguments: "{}",
  call_id: "abc",
};
for (const engine of ["live", "realtime"] as const) {
  const live = engine === "live";
  const options = {
    engine,
    voice: "marin" as const,
    model: "gpt-6-luna",
    sdp: "v=0 offer",
  };
  test(`${engine}: sends only a server-authenticated SDP request and returns an SDP answer`, async () => {
    let init: RequestInit | undefined,
      url = "";
    const result = await exchange("test-key", options, async (u, i) => {
      url = String(u);
      init = i;
      return live
        ? Response.json({ transport: { sdp: "v=0 answer" } })
        : new Response("v=0 answer");
    });
    assert.equal(result.sdp, "v=0 answer");
    assert.equal(
      url,
      "https://api.openai.com/v1/" +
        (live ? "live/sessions" : "realtime/calls"),
    );
    assert.equal(
      new Headers(init?.headers).get("authorization"),
      "Bearer test-key",
    );
    const body = init?.body;
    const session =
      typeof body === "string"
        ? JSON.parse(body).session
        : JSON.parse(String((body as FormData).get("session")));
    assert.equal(session.model, live ? "gpt-live-1.1" : "gpt-realtime-2.1");
    assert.equal(
      (live ? session.delegation.responses : session).tools.length,
      15,
    );
    const tools = (live ? session.delegation.responses : session).tools;
    const groups = ["pinned", "inbox", "working", "snoozed", "settled"];
    for (const name of ["search_threads", "get_session_status", "get_active_agents"]) {
      const tool = tools.find((t: { name: string }) => t.name === name);
      for (const group of groups) assert.ok(tool.description.includes(group));
      if (name === "search_threads") assert.deepEqual(tool.parameters.properties.group.enum, groups);
    }
    assert.ok(!JSON.stringify(session).includes("test-key"));
  });
  test(`${engine}: handles tool rounds once, even with repeated completion events`, async () => {
    const sent: object[] = [],
      calls: string[] = [];
    const p = new Protocol(engine, (x) => sent.push(x), {
      execute: async (c) => {
        calls.push(c.call_id);
        return "ok";
      },
      caption() {},
      ready() {},
      error: assert.fail,
    });
    const event = (e: object) =>
      p.accept(
        JSON.stringify(
          live ? { type: "response.event", delegation_id: "d", event: e } : e,
        ),
      );
    event({ type: "response.created", response: { id: "r" } });
    event({ type: "response.output_item.done", response_id: "r", item });
    const done = {
      type: live ? "response.completed" : "response.done",
      response: { id: "r", status: "completed", output: live ? [] : [item] },
    };
    event(done);
    event(done);
    await p.settled();
    assert.deepEqual(calls, ["abc"]);
    assert.deepEqual(sent, [
      {
        type: live ? "response.item.create" : "conversation.item.create",
        item: { type: "function_call_output", call_id: "abc", output: '"ok"' },
      },
      { type: "response.create" },
    ]);
    p.close();
    assert.equal(p.announce("thread", "done"), false);
  });
  test(`${engine}: cancelled response cannot fire a tool`, async () => {
    let n = 0;
    const p = new Protocol(engine, () => n++, {
      execute: async () => n++,
      caption() {},
      ready() {},
      error: assert.fail,
    });
    for (const event of [
      { type: "response.output_item.done", response_id: "r", item },
      {
        type: live ? "response.cancelled" : "response.done",
        response: { id: "r", status: "cancelled", output: [item] },
      },
    ])
      p.accept(
        JSON.stringify(live ? { type: "response.event", event } : event),
      );
    await p.settled();
    assert.equal(n, 0);
  });
}
test("no key, no connection; provider secrets never returned on error", async () => {
  const o = {
    engine: "live" as const,
    voice: "marin" as const,
    model: "test",
    sdp: "v=0",
  };
  const absent = await exchange("", o, async () => assert.fail());
  assert.equal(absent.sdp, "");
  const bad = await exchange(
    "hidden",
    o,
    async () => new Response("hidden", { status: 401 }),
  );
  assert.ok(!bad.error.includes("hidden"));
  assert.match(bad.error, /401/);
});
test("feed keeps Pi newest-last order and excludes tool activity", async () => {
  const items = [1, 2].map((id) => ({
    id,
    model: [
      {
        role: "assistant",
        stopReason: "stop",
        content: [{ type: "text", text: String(id) }],
      },
    ],
  }));
  const feed = roamFeed(
    { can: { read: { entries: async () => ({ items }) } } } as never,
    {} as never,
  );
  assert.deepEqual(
    (await feed.history()).map((m) => m.id),
    [1, 2],
  );
});
test("a stale confirmation cannot send after hangup or permission removal", async () => {
  for (const end of [true, false]) {
    let n = 0,
      enabled = true;
    const decision = Promise.withResolvers<boolean>();
    const host: Host = {
      threads: () => (enabled ? [{ id: "a", title: "Alpha" }] : []),
      current: () => "a",
      channel: async () => ({
        submit: async () => {
          n++;
        },
        history: async () => [],
        stop: async () => {},
      }),
      open() {},
      create: async () => "",
      confirm: () => decision.promise,
      log() {},
    };
    const c = new Control(host);
    const action = c.execute({
      ...item,
      name: "send_message",
      arguments: JSON.stringify({ delivery: "steer", text: "go" }),
    });
    if (end) c.close();
    else enabled = false;
    decision.resolve(true);
    await assert.rejects(action);
    assert.equal(n, 0);
  }
});
test("starting session stays default after navigation; named threads work without selection", async () => {
  const seen: string[] = [];
  let visible = "a";
  const host: Host = {
    threads: () => [
      { id: "a", title: "Backend" },
      { id: "b", title: "Frontend" },
    ],
    current: () => visible,
    channel: async (id) => ({
      history: async () => {
        seen.push(id);
        return [];
      },
      submit: async () => {
        seen.push(id);
      },
      stop: async () => {},
    }),
    open: (id) => {
      visible = id;
    },
    create: async () => "",
    confirm: async () => true,
    log() {},
  };
  const call = new Control(host, "a");
  await call.execute({ ...item, name: "open_thread", arguments: '{"id":"b"}' });
  await call.execute({ ...item, name: "read_thread" });
  await call.execute({
    ...item,
    name: "send_message",
    arguments: JSON.stringify({ id: "b", text: "hello", delivery: "steer" }),
  });
  assert.deepEqual(seen, ["a", "b"]);
  assert.equal(visible, "b");
  const results = await call.execute(item);
  assert.ok(Array.isArray(results));
  assert.ok(results[0].defaultThread && results[1].viewed);
});
