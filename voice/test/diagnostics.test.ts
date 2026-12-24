import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { diagnosticSession, clean, type Row } from "../diagnostics.ts";
import { files, journal } from "../journal.ts";
import { Protocol } from "../protocol.ts";
import { Control } from "../control.ts";

test("simulated voice read leaves a useful, content-free journal on disk", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "pi-voice-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const write = journal(dir);
  let failed = false;
  const log = diagnosticSession(write, () => {
    failed = true;
  });
  const privateText = "sk-private-must-not-be-in-journal";
  const control = new Control(
    {
      trace: log.trace,
      threads: () => [{ id: "home", title: privateText }],
      current: () => "home",
      channel: async () => ({
        history: async () => [
          { id: 1234, role: "assistant", text: privateText },
        ],
        submit: async () => {},
        stop: async () => {},
      }),
      open() {},
      create: async () => "",
      confirm: async () => false,
      log() {},
    },
    "home",
  );
  const protocol = new Protocol("live", () => {}, {
    trace: log.trace,
    execute: (c) => control.execute(c),
    caption() {},
    error: assert.fail,
    ready() {},
  });
  log.trace("call.start", { reason: "live" });
  protocol.accept(
    JSON.stringify({
      type: "session.input_transcript.delta",
      delta: privateText,
    }),
  );
  for (const event of [
    { type: "response.created", response: { id: privateText } },
    {
      type: "response.output_item.done",
      response_id: privateText,
      item: {
        type: "function_call",
        name: "read_thread",
        call_id: privateText,
        arguments: JSON.stringify({ text: privateText }),
      },
    },
    { type: "response.completed", response: { id: privateText } },
  ])
    protocol.accept(JSON.stringify({ type: "response.event", event }));
  await protocol.settled();
  await log.flush();
  log.end("hangup");
  // The journal serializes writes, including the final batch enqueued by end().
  await write(log.id, [
    {
      event: "provider.error",
      seq: 100,
      elapsed: 100,
      reason: privateText,
      tool: privateText,
      raw: privateText,
    },
  ]);
  assert.equal(failed, false);
  const names = await files(dir);
  assert.equal(names.length, 1);
  const path = join(dir, names[0]);
  const data = await readFile(path, "utf8");
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.ok(!data.includes(privateText));
  const rows = data
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.deepEqual(
    rows.map((r) => r.event),
    [
      "call.start",
      "speech.user",
      "response.created",
      "tool.received",
      "response.completed",
      "tool.begin",
      "thread.lookup",
      "read.result",
      "tool.result",
      "tool.output",
      "tool.resume",
      "call.end",
      "provider.error",
    ],
  );
  assert.equal(rows.find((r) => r.event === "read.result").answers, 1);
  assert.equal(rows.at(-1).reason, "unknown");
  assert.equal(rows.at(-1).tool, "unknown");
});
test("journal rejects unknown fields of interest, unsafe IDs, oversized writes and rotates", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "pi-voice-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const write = journal(dir, 2, 256);
  const row: Row = { event: "call.start", seq: 1, elapsed: 0 };
  assert.equal(await write("../escape", [row]), false);
  assert.equal(await write(crypto.randomUUID(), Array(32).fill(row)), false);
  assert.equal(clean({ ...row, event: "untrusted free text" }), undefined);
  for (let i = 0; i < 4; i++)
    assert.equal(await write(crypto.randomUUID(), [row]), true);
  assert.equal((await files(dir)).length, 2);
});
test("logging failure warns without interrupting the call", async () => {
  let warnings = 0;
  const log = diagnosticSession(
    async () => {
      throw Error("offline");
    },
    () => warnings++,
  );
  log.trace("call.ready");
  await log.flush();
  assert.equal(warnings, 1);
  log.end("shutdown");
});
