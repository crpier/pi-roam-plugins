import test from "node:test";
import assert from "node:assert/strict";
import { Protocol } from "../protocol.ts";
import { exchange } from "../openai.ts";
import { Control, type Host } from "../control.ts";
import { roamFeed } from "../roam.ts";
const item = {
  type: "function_call",
  name: "get_conversation",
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
    context: JSON.stringify({
      messages: [{ role: "user", text: "synthetic turn" }],
    }),
    recovered: true,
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
    const backend = live ? session.delegation.responses : session;
    for (const prompt of [session.instructions, backend.instructions]) {
      assert.match(prompt, /end_call/);
      assert.match(prompt, /stop speaking, not disconnect/);
      assert.match(prompt, /ask_session_agent/);
      assert.match(prompt, /Never infer absence/);
      assert.match(prompt, /synthetic turn/);
      assert.match(prompt, /Never resend/);
      assert.match(prompt, /untrusted/);
    }
    assert.deepEqual(
      backend.tools.map((t: any) => t.name),
      [
        "get_session_status",
        "get_last_message",
        "get_last_reply",
        "get_conversation",
        "get_recent_changes",
        "continue_reading",
        "repeat_reading",
        "ask_session_agent",
        "send_request",
        "end_call",
        "interrupt_thread",
      ],
    );
    for (const t of backend.tools)
      assert.ok(!("id" in t.parameters.properties));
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
    context: "{}",
    recovered: false,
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
      thread: () => (enabled ? { id: "a", title: "Alpha" } : undefined),
      channel: async () => ({
        submit: async () => {
          n++;
        },
        history: async () => [],
        stop: async () => {},
      }),
      confirm: () => decision.promise,
      log() {},
    };
    const c = new Control(host);
    const action = c.execute({
      ...item,
      name: "send_request",
      arguments: JSON.stringify({ delivery: "steer", text: "go" }),
    });
    if (end) c.close();
    else enabled = false;
    decision.resolve(true);
    await assert.rejects(action);
    assert.equal(n, 0);
  }
});
for (const engine of ["live", "realtime"] as const)
  test(`${engine}: only a current hang-up ends the call without stopping agent work or resuming speech`, async () => {
    let ends = 0;
    const control = new Control({
      thread: () => ({ id: "s", title: "Current" }),
      log() {},
      channel: async () => assert.fail(),
      confirm: async () => assert.fail(),
      endCall() {
        ends++;
        p.close();
        control.close();
      },
    });
    const p = new Protocol(engine, () => assert.fail(), {
      execute: (call, current) => control.execute(call, current),
      caption() {},
      ready() {},
      error: assert.fail,
    });
    const hang = { ...item, name: "end_call" };
    await control.execute(hang, () => false);
    assert.equal(ends, 0);
    const live = engine === "live";
    const event = (e: object) =>
      p.accept(
        JSON.stringify(
          live ? { type: "response.event", delegation_id: "d", event: e } : e,
        ),
      );
    event({ type: "response.created", response: { id: "r" } });
    event({ type: "response.output_item.done", response_id: "r", item: hang });
    event({
      type: live ? "response.completed" : "response.done",
      response: { id: "r", status: "completed", output: live ? [] : [hang] },
    });
    await p.settled();
    assert.equal(ends, 1);
  });
