import { test } from "node:test";
import assert from "node:assert/strict";
import { SpokenTail, type Origin } from "../handoff.ts";
import { Control } from "../control.ts";
import { Protocol } from "../protocol.ts";
import { roamFeed, message } from "../roam.ts";
import { followChat } from "../sync.ts";
import { setImmediate as tick } from "node:timers/promises";
const origin = { session: crypto.randomUUID(), conversation: "1" } as Origin;
test("captions are bounded by speaker, time and size; only the delta goes to each handoff", () => {
  const t = new SpokenTail();
  t.append("You", "which ", 10);
  t.append("You", "option?", 25);
  t.append("Pi", "green", 30);
  t.append("Pi", "blue", 2500);
  const a = t.take(origin)!;
  assert.deepEqual(
    a.lines.map((x) => x.text),
    ["which option?", "green", "blue"],
  );
  assert.equal(t.take(origin), undefined);
  for (let i = 0; i < 8; i++) t.append("You", String(i), 5000 + i * 3000);
  assert.equal(t.take(origin)!.lines.length, 6);
  for (let i = 0; i < 6; i++)
    t.append("You", "🚀".repeat(500), 35000 + i * 3000);
  const b = t.snapshot(origin)!;
  assert.ok(b.lines.map((l) => l.text).join("").length <= 2400);
  for (const line of b.lines)
    assert.ok(line.text.isWellFormed() && line.text.length <= 800);
});
test("a native chip carries the reviewed dialogue once, still correlates replies, and stays out of readback", async () => {
  const t = new SpokenTail();
  const sent: any[] = [];
  const entries: any[] = [];
  const feed = roamFeed(
    {
      can: {
        read: { entries: async () => ({ items: entries }) },
        send: { submit: async (x: unknown) => sent.push(x) },
      },
    } as never,
    {} as never,
  );
  let approve = false;
  const c = new Control({
    thread: () => ({ id: origin.session, title: "Test" }),
    log() {},
    channel: async () => ({ ...feed, stop: async () => {} }),
    handoff: () => t.take(origin),
    confirm: async (prompt) => {
      if (approve) {
        assert.match(prompt, /Pi: Use green/);
        assert.doesNotMatch(prompt, /rejected/);
        t.append("You", "After preview");
      }
      return approve;
    },
  });
  const send = () =>
    c.execute({
      name: "send_request",
      arguments: JSON.stringify({ text: "Use option two" }),
      call_id: crypto.randomUUID(),
    });
  t.append("You", "rejected");
  await send();
  assert.equal(sent.length, 0);
  approve = true;
  t.append("Pi", "Use green");
  t.append("You", "Yes");
  await send();
  assert.equal(t.take(origin)?.lines[0].text, "After preview");
  const [chip, body] = sent[0].parts;
  assert.equal(body, " Use option two");
  assert.equal(chip.subject.lines.length, 2);
  assert.equal(chip.subject.request, sent[0].requestId);
  const label = "@" + chip.label;
  entries.push({
    id: 1,
    data: {
      author: { kind: "person" },
      mentions: [{ ...chip, at: 0, end: label.length }],
    },
    model: [
      {
        role: "user",
        content: [
          { type: "text", text: "<sender/>" },
          { type: "text", text: label + body },
          { type: "text", text: "Use green" },
        ],
      },
    ],
  });
  assert.match(
    message(entries[0])[0].text,
    /^\[Voice request .+\] Use option two$/,
  );
  assert.doesNotMatch(await c.startup(), /green|Voice request|Voice context/);
  entries.push({
    id: 2,
    model: [
      {
        role: "assistant",
        stopReason: "stop",
        content: [{ type: "text", text: "done" }],
      },
    ],
  });
  const heard: string[] = [];
  await c.check((_, text) => {
    heard.push(text);
    return true;
  });
  assert.deepEqual(heard, ["done"]);
});
for (const engine of ["live", "realtime"] as const)
  test(
    engine +
      ": fresh typed context is silent, bounded and keeps the no-replay rule",
    () => {
      const events: any[] = [];
      const p = new Protocol(engine, (e) => events.push(e), {
        ready() {},
        error: assert.fail,
        caption: assert.fail,
        execute: async () => assert.fail(),
      });
      const text = JSON.stringify({
        messages: [{ role: "user", text: "switch to blue" + "🟦".repeat(450) }],
      });
      p.refresh(text, true);
      assert.equal(events[0].type, "session.update");
      assert.match(JSON.stringify(events[0]), /Never resend/);
      assert.match(JSON.stringify(events[0]), /switch to blue/);
      if (engine === "live") {
        assert.equal(events[1].type, "session.thinking.append");
        assert.ok(Buffer.byteLength(events[1].content) < 500);
      }
      assert.ok(
        !events.some((e) =>
          ["response.create", "session.commentary.append"].includes(e.type),
        ),
      );
      const n = events.length;
      p.close();
      p.refresh(text, false);
      assert.equal(events.length, n);
    },
  );
test("activity bursts coalesce and stale contexts do not escape after navigation", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending = Promise.withResolvers<string>();
  let calls = 0;
  const snapshots: string[] = [];
  const sync = followChat(
    async () => (++calls === 1 ? pending.promise : "latest"),
    (value) => snapshots.push(value),
    assert.fail,
  );
  sync.notify();
  sync.notify();
  t.mock.timers.tick(150);
  sync.notify();
  pending.resolve("old");
  await tick();
  t.mock.timers.tick(150);
  await tick();
  assert.deepEqual(snapshots, ["latest"]);
  sync.notify();
  t.mock.timers.tick(150);
  sync.close();
  await tick();
  assert.deepEqual(snapshots, ["latest"]);
});
test("Realtime late transcription stays in its turn, not the next request; barge-in drops interrupted playback", () => {
  const spoken = new SpokenTail();
  const p = new Protocol("realtime", () => {}, {
    spoken,
    ready() {},
    error: assert.fail,
    execute: async () => assert.fail(),
    caption() {},
  });
  const push = (type: string, data: object = {}) =>
    p.accept(JSON.stringify({ type, ...data }));
  push("input_audio_buffer.speech_started", { item_id: "a" });
  push("input_audio_buffer.speech_stopped");
  push("conversation.item.input_audio_transcription.delta", {
    item_id: "a",
    delta: "partial",
  });
  push("response.output_audio_transcript.delta", {
    response_id: "first",
    delta: "green or blue",
  });
  push("conversation.item.input_audio_transcription.completed", {
    item_id: "a",
    transcript: "what options?",
  });
  push("input_audio_buffer.speech_started", { item_id: "b" });
  push("input_audio_buffer.speech_stopped");
  assert.deepEqual(
    spoken.take(origin)?.lines.map((l) => l.text),
    ["what options?", "green or blue"],
  );
  push("conversation.item.input_audio_transcription.completed", {
    item_id: "b",
    transcript: "too late",
  });
  push("output_audio_buffer.started", { response_id: "r" });
  push("response.output_audio_transcript.delta", {
    response_id: "r",
    delta: "not heard",
  });
  push("input_audio_buffer.speech_started", { item_id: "c" });
  push("response.output_audio_transcript.delta", {
    response_id: "r",
    delta: "stale",
  });
  assert.equal(spoken.snapshot(origin), undefined);
  p.close();
});
test("replay after reconnect never consumes fresh captions, and a new turn cancels a send awaiting access", async () => {
  const t = new SpokenTail();
  t.append("You", "first");
  let sends = 0,
    reviews = 0;
  let current = true;
  const c = new Control({
    thread: () => ({ id: origin.session, title: "Test" }),
    log() {},
    channel: async () => {
      current = false;
      return {
        history: async () => [],
        stop: async () => {},
        submit: async () => {
          sends++;
        },
      };
    },
    handoff: () => t.take(origin),
    confirm: async () => {
      reviews++;
      return true;
    },
  });
  const cmd = {
    name: "send_request",
    arguments: JSON.stringify({ text: "hello" }),
    call_id: "duplicate",
  };
  await assert.rejects(
    c.execute(cmd, () => current),
    /Stale turn/,
  );
  t.append("You", "second");
  await assert.rejects(c.execute(cmd), /Stale turn/);
  assert.equal(sends, 0);
  assert.equal(reviews, 1);
  assert.equal(t.snapshot(origin)?.lines[0].text, "second");
});
