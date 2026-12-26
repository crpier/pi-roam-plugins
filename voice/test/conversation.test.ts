import { test } from "node:test";
import assert from "node:assert/strict";
import {
  getActivity,
  setActivity,
  subscribeActivity,
} from "../conversation.ts";
import { Protocol } from "../protocol.ts";
function fixture(engine: "live" | "realtime", execute = async () => "ok") {
  const sent: object[] = [],
    mute: boolean[] = [];
  const p = new Protocol(engine, (x) => sent.push(x), {
    recovered: true,
    playback: (on) => mute.push(on),
    execute,
    ready() {},
    caption() {},
    error: assert.fail,
  });
  const send = (type: string, data: object = {}) =>
    p.accept(JSON.stringify({ type, ...data }));
  const response = (type: string, id: string, output: object[] = []) => {
    const event = { type, response: { id, status: "completed", output } };
    if (engine === "live")
      send("response.event", { delegation_id: "d", event });
    else send(type, event);
  };
  return { p, sent, mute, send, response };
}
const item = {
  type: "function_call",
  name: "read_thread",
  call_id: "1",
  arguments: "{}",
};
test("floor follows user → thinking → buffered playout; announcements require silence after actual playout", (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const { p, send, response } = fixture("realtime");
  const states: string[] = [];
  setActivity("listening");
  const off = subscribeActivity(() => states.push(getActivity()));
  send("input_audio_buffer.speech_started");
  send("input_audio_buffer.speech_stopped");
  t.mock.timers.tick(1800);
  assert.equal(p.announce("a", "b"), false);
  response("response.created", "r");
  send("output_audio_buffer.started", { response_id: "r" });
  response("response.done", "r");
  t.mock.timers.tick(3000);
  assert.equal(p.announce("a", "b"), false);
  send("output_audio_buffer.stopped");
  off();
  assert.deepEqual(states, ["user", "thinking", "speaking", "listening"]);
  t.mock.timers.tick(1699);
  assert.equal(p.announce("a", "b"), false);
  t.mock.timers.tick(1);
  assert.equal(p.announce("a", "b"), true);
  assert.equal(p.announce("a", "b"), false);
  p.close();
});
for (const engine of ["live", "realtime"] as const) {
  const live = engine === "live";
  test(`${engine}: recovered sessions instruct against accidental replay`, () => {
    const { p, send, sent } = fixture(engine);
    send(live ? "session.started" : "session.created");
    assert.match(JSON.stringify(sent), /Never resend/);
    p.close();
  });
  test(`${engine}: barge-in silences playback and retires stale function calls`, async () => {
    let count = 0;
    const { p, send, response, sent, mute } = fixture(engine, async () =>
      String(++count),
    );
    response("response.created", "old");
    send(
      live
        ? "session.output_transcript.delta"
        : "response.output_audio_transcript.delta",
      { delta: "test" },
    );
    send(
      live
        ? "session.input_transcript.delta"
        : "input_audio_buffer.speech_started",
      { delta: "stop" },
    );
    assert.equal(getActivity(), "user");
    assert.deepEqual(mute, [true]);
    response(live ? "response.completed" : "response.done", "old", [item]);
    send(
      live
        ? "session.input_transcript.done"
        : "input_audio_buffer.speech_stopped",
    );
    await p.settled();
    assert.equal(count, 0);
    assert.deepEqual(sent, []);
    assert.deepEqual(mute, [true, false]);
    p.close();
  });
  test(`${engine}: slow work acknowledged once, interrupted work cannot resume or execute remaining calls`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
    const task = Promise.withResolvers<string>();
    let count = 0;
    const { p, send, response, sent } = fixture(engine, async () => {
      count++;
      return task.promise;
    });
    response("response.created", "r");
    response(live ? "response.completed" : "response.done", "r", [
      item,
      { ...item, call_id: "2" },
    ]);
    await Promise.resolve();
    assert.equal(getActivity(), "working");
    t.mock.timers.tick(1499);
    assert.equal(sent.length, 0);
    t.mock.timers.tick(4000);
    assert.equal(sent.length, 1);
    assert.match(JSON.stringify(sent), /acknowledgement/);
    send("input_audio_buffer.speech_started");
    task.resolve("ok");
    await p.settled();
    assert.equal(count, 1);
    assert.equal(sent.length, 1);
    p.close();
  });
}
test("ordinary Live speech suppresses redundant acknowledgement and close clears delayed callbacks", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { p, send, sent } = fixture("live");
  send("session.delegation.created", { delegation_id: "d" });
  send("session.output_transcript.delta", { delta: "Checking" });
  t.mock.timers.tick(5000);
  assert.deepEqual(sent, []);
  assert.equal(p.announce("a", "b"), false);
  p.close();
  setActivity("idle");
  t.mock.timers.tick(10000);
  assert.equal(getActivity(), "idle");
});
test("cancelled Live delegation cannot dispatch a late tool or leave the announcement gate locked", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  let n = 0;
  const { p, send, response } = fixture("live", async () => String(++n));
  send("session.delegation.created", { delegation: { id: "d" } });
  response("response.created", "r");
  send("session.delegation.cancelled");
  response("response.completed", "r", [item]);
  await p.settled();
  assert.equal(n, 0);
  t.mock.timers.tick(1800);
  assert.equal(p.announce("a", "b"), true);
  p.close();
});
test("reconnection keeps priority over activity timers and suppresses acknowledgement", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { p, send, sent } = fixture("live");
  send("session.delegation.created", { delegation_id: "d" });
  setActivity("reconnecting");
  t.mock.timers.tick(3000);
  assert.deepEqual(sent, []);
  assert.equal(getActivity(), "reconnecting");
  p.close();
  setActivity("idle");
});
