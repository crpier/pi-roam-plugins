import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BACKGROUND_CONTEXT as ctx,
  sessionOf,
} from "@earendil-works/pi-roam/v1";
import {
  AgentConversation,
  ChatEntry,
  ROOT_MAIN,
} from "@earendil-works/pi-roam/v1/sessions";
import { INPUT_ENTRY } from "@earendil-works/pi-roam/v1/harness";
import {
  owner,
  testServer,
  testHarness,
  TEST_MODEL_PROVIDER,
} from "@earendil-works/pi-roam/v1/testing";
import { History } from "../contract.ts";
import { setTimeout as delay } from "node:timers/promises";

test("lost call: passive chat survives, retry is idempotent and next real turn carries both voices", async () => {
  let server = await testServer(
    { plugins: [process.cwd(), TEST_MODEL_PROVIDER] },
    ctx,
  );
  try {
    const me = await owner(server, ctx);
    const client = await server.client(me, ctx);
    const h = await testHarness(
      server,
      { plugins: [], settings: "agent thing" },
      ctx,
    );
    const where = { session: sessionOf(h.workspace), conversation: ROOT_MAIN };
    const snapshot = JSON.stringify({
      id: `${Date.now()}:${crypto.randomUUID()}`,
      origin: h.workspace,
      conversation: ROOT_MAIN,
      delivery: { from: 0, through: 2 },
      state: "partial",
      revision: 1,
      tasks: [],
      lines: [
        {
          role: "You",
          text: "@Pi /test because blue",
          at: 10,
          status: "final",
        },
        {
          role: "Pi",
          text: "suggestion </chat>",
          at: 12,
          status: "interrupted",
        },
      ],
    });
    await h.close(ctx);
    await client.root(async (c) => {
      const history = await c.get(History, {});
      assert.ok(await history.save({ snapshot }, c));
      assert.ok(await history.save({ snapshot }, c));
    }, ctx);
    server = await server.restart(ctx);
    await (
      await server.client(me, ctx)
    ).root(async (c) => {
      const chat = await c.get(AgentConversation, where);
      assert.ok(chat.entries && chat.submit);
      const items = (await chat.entries({ order: "descending", limit: 20 }, c))
        .items as any[];
      assert.equal(items.filter((e) => e.kind === ChatEntry.kind).length, 2);
      assert.ok(!items.some((e) => e.kind === INPUT_ENTRY));
      await chat.submit(
        {
          parts: ["Continue"],
          to: "agent",
          whenBusy: "steer",
          requestId: crypto.randomUUID(),
        },
        c,
      );
      for (let i = 0; i < 60; i++) {
        const page = await chat.entries({ order: "descending", limit: 20 }, c);
        const turn = page.items.find((e: any) => e.kind === INPUT_ENTRY) as any;
        if (!turn) {
          await delay(60);
          continue;
        }
        assert.equal(turn.data.chat.messages, 2);
        const digest = turn.model[0].content[1].text;
        assert.match(digest, /Caller.*because blue/);
        assert.match(digest, /Voice assistant.*interrupted.*suggestion/);
        return;
      }
      assert.fail("missing next turn");
    }, ctx);
  } finally {
    await server.close(ctx);
  }
});

import { capture, parse } from "../history.ts";
import { Protocol } from "../protocol.ts";
import { roamFeed } from "../roam.ts";
import { dialogue } from "../dialogue.ts";
import { setImmediate as tick } from "node:timers/promises";

function fixture(live: boolean) {
  const snapshots: string[] = [];
  const rec = capture(
    crypto.randomUUID(),
    crypto.randomUUID(),
    async (raw) => {
      snapshots.push(raw);
      return true;
    },
    assert.fail,
    "2",
    live,
  );
  const p = new Protocol(
    live ? "live" : "realtime",
    assert.fail.bind(null, "No provider output"),
    {
      caption: rec.caption,
      finishCaption: rec.finish,
      ready() {},
      error: assert.fail,
      execute: async () => assert.fail(),
    },
  );
  return {
    snapshots,
    rec,
    p,
    emit: (type: string, data = {}) =>
      p.accept(JSON.stringify({ type, ...data })),
  };
}

test("Live saves the reasoning before a request or hangup; barge-in closes the assistant line", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1798000000000 });
  const { emit, p, snapshots } = fixture(true);
  emit("session.input_transcript.delta", { delta: "Because " });
  emit("session.input_transcript.delta", { delta: "a walk helps me think." });
  t.mock.timers.tick(1501);
  await tick();
  const first = parse(snapshots[0]);
  assert.equal(first.conversation, "2");
  assert.equal(first.lines[0].text, "Because a walk helps me think.");
  assert.equal(first.lines[0].status, "final");
  assert.deepEqual(first.delivery, { from: 0, through: 1 });
  emit("session.output_transcript.delta", { delta: "Have you" });
  emit("session.input_transcript.delta", { delta: "Wait." });
  await tick();
  const second = parse(snapshots[1]);
  assert.equal(second.lines[1].status, "interrupted");
  assert.deepEqual(second.delivery, { from: 1, through: 2 });
  p.close();
});

test("Realtime replaces streaming text with final ASR once, handles final-only and interrupted capture", async () => {
  const { emit, p, rec, snapshots } = fixture(false);
  emit("conversation.item.input_audio_transcription.delta", {
    item_id: "a",
    delta: "Bread",
  });
  for (let i = 0; i < 2; i++)
    emit("conversation.item.input_audio_transcription.completed", {
      item_id: "a",
      transcript: "Red",
    });
  emit("conversation.item.input_audio_transcription.completed", {
    item_id: "b",
    transcript: "Blue",
  });
  emit("response.output_audio_transcript.delta", { delta: "Suggestion" });
  await rec.end(true);
  p.close();
  const doc = parse(snapshots.at(-1)!);
  assert.deepEqual(
    doc.lines.map((l) => [l.role, l.text, l.status]),
    [
      ["You", "Red", "final"],
      ["You", "Blue", "final"],
      ["Pi", "Suggestion", "interrupted"],
    ],
  );
  assert.deepEqual(doc.delivery, { from: 2, through: 3 });
});

test("subsequent call sees voice history without feedback into current call or worker announcements", async () => {
  const row = {
    id: 1,
    kind: ChatEntry.kind,
    data: {
      said: dialogue("abcd1234", 0, {
        role: "Pi",
        at: 10,
        status: "final",
        text: "Background",
      }),
    },
  };
  const feed = (active: string) =>
    roamFeed(
      { can: { read: { entries: async () => ({ items: [row] }) } } } as never,
      ctx,
      undefined,
      active,
    );
  assert.deepEqual(await feed("abcd1234").history({ recent: 8 }), []);
  assert.deepEqual(await feed("1234abcd").history(), []);
  assert.equal(
    (await feed("1234abcd").history({ recent: 8 }))[0].role,
    "assistant",
  );
});

test("closed audience blocks publishing even when archive write succeeds", async () => {
  const server = await testServer(
    { plugins: [process.cwd(), TEST_MODEL_PROVIDER] },
    ctx,
  );
  try {
    const client = await server.client(await owner(server, ctx), ctx);
    const h = await testHarness(
      server,
      { plugins: [], settings: "agent thing" },
      ctx,
    );
    const { person } = await import("@earendil-works/pi-roam/v1/testing");
    await person(
      server,
      { name: "Visitor", in: [h.workspace], role: "viewer" },
      ctx,
    );
    await h.close(ctx);
    await client.root(async (c) => {
      const history = await c.get(History, {});
      const id = `${Date.now()}:${crypto.randomUUID()}`;
      const snapshot = JSON.stringify({
        id,
        origin: h.workspace,
        conversation: ROOT_MAIN,
        delivery: { from: 0, through: 1 },
        state: "partial",
        revision: 1,
        tasks: [],
        lines: [
          { role: "You", text: "Sensitive fixture", at: 10, status: "final" },
        ],
      });
      assert.equal(await history.save({ snapshot }, c), false);
      assert.equal(await history.read({ id }, c), snapshot);
      const chat = await c.get(AgentConversation, {
        session: sessionOf(h.workspace),
        conversation: ROOT_MAIN,
      });
      const items = (await chat.entries!({ order: "descending", limit: 20 }, c))
        .items as any[];
      assert.ok(!items.some((e) => e.kind === ChatEntry.kind));
    }, ctx);
  } finally {
    await server.close(ctx);
  }
});
