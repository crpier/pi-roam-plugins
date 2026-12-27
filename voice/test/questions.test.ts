import { test } from "node:test";
import assert from "node:assert/strict";
import { Control } from "../control.ts";
import { type Message } from "../dispatcher.ts";
import { capture, parse, type Transcript } from "../history.ts";
import { SpokenTail, type Origin } from "../handoff.ts";
import { filler } from "../filler.ts";

test("a question goes through review once, and only its actual reply is announced", async () => {
  const history: Message[] = [
    { id: 1, role: "assistant", text: "Journal only" },
  ];
  let approve = false,
    reviews = 0;
  const c = new Control({
    thread: () => ({ id: "a", title: "Current" }),
    log() {},
    confirm: async (prompt) => {
      reviews++;
      assert.match(prompt, /Answer without making changes/);
      return approve;
    },
    channel: async () => ({
      history: async () => history,
      submit: async (text, mode) => {
        assert.equal(mode, "steer");
        assert.match(text, /check all pages/);
        assert.match(text, /Which projects support my objectives/);
        history.push({ id: 2, role: "user", text });
      },
      stop: async () => assert.fail(),
    }),
  });
  const call = {
    name: "ask_session_agent",
    arguments: JSON.stringify({
      text: "Which projects support my objectives?",
    }),
    call_id: "1",
  };
  assert.deepEqual(await c.execute(call), { cancelled: true });
  assert.equal(history.length, 1);
  approve = true;
  call.call_id = "2";
  const results = await Promise.all([c.execute(call), c.execute(call)]);
  assert.equal(reviews, 2);
  assert.equal(history.length, 2);
  assert.ok(results.every((r) => (r as { pending: boolean }).pending));
  await c.check(() => assert.fail());
  history.push({
    id: 3,
    role: "assistant",
    text: "Five projects: A, B, C, D, E.",
  });
  const heard: string[] = [];
  await c.check((_, text) => {
    heard.push(text);
    return true;
  });
  await c.check(() => assert.fail());
  assert.deepEqual(heard, ["Five projects: A, B, C, D, E."]);
});
test("procedural lines stay out of archive, delivery indices, retries and handoff", async () => {
  const origin = { session: crypto.randomUUID(), conversation: "1" } as Origin;
  const tail = new SpokenTail();
  const saves: Transcript[] = [];
  const r = capture(
    crypto.randomUUID(),
    origin.session,
    async (raw) => {
      saves.push(parse(raw));
      return saves.length !== 1;
    },
    () => assert.fail(),
    "1",
    true,
  );
  for (const [role, text] of [
    ["You", "Sure."],
    ["Pi", "Yeah — lemme check what we’ve got."],
    ["You", "What are my projects?"],
    ["Pi", "Sure, let me look into that for you."],
    ["Pi", "Sure, but that conflicts with your earlier goal."],
  ] as const) {
    r.caption(role, text);
    tail.append(
      role,
      text,
      Date.now() + saves.length * 3000,
      crypto.randomUUID(),
    );
    r.finish(role, "final");
    await r.flush();
  }
  await r.end();
  assert.deepEqual(saves[0], saves[1]);
  const expected = [
    "Sure.",
    "What are my projects?",
    "Sure, but that conflicts with your earlier goal.",
  ];
  assert.deepEqual(
    saves.at(-1)?.lines.map((l) => l.text),
    expected,
  );
  assert.deepEqual(
    tail.take(origin)?.lines.map((l) => l.text),
    expected,
  );
  assert.deepEqual(saves.at(-1)?.delivery, { from: 3, through: 3 });
  for (const s of saves)
    assert.ok(s.lines.every((l) => expected.includes(l.text)));
});
test("preserve mixed answers, results, questions, caller speech and evolving captions", async () => {
  for (const t of [
    "Lemme double-check.",
    "Ah, okay, lemme check.",
    "Give me a second.",
    "Absolutely, I can help with that.",
    "I’m checking your objectives now.",
  ]) {
    assert.ok(filler("Pi", t));
    assert.ok(!filler("You", t));
  }
  for (const t of [
    "Sure?",
    "I checked your objectives.",
    "Let me check. I found five.",
    "Let me check whether you want this saved.",
  ])
    assert.ok(!filler("Pi", t));
  const saves: Transcript[] = [];
  const r = capture(
    crypto.randomUUID(),
    crypto.randomUUID(),
    async (raw) => {
      saves.push(parse(raw));
      return true;
    },
    () => assert.fail(),
    "1",
  );
  r.caption("Pi", "Sure", "k");
  await r.flush();
  r.caption("Pi", ", but no.", "k");
  r.finish("Pi", "final", "k");
  await r.end();
  assert.equal(saves.at(-1)?.lines[0]?.text, "Sure, but no.");
});
