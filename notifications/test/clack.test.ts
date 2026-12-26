import { test } from "node:test";
import assert from "node:assert/strict";
import { Answers, once, shouldPlay } from "../clack.ts";

test("only new answers ring, including voice sessions, not old rows or status changes", () => {
  const a = new Answers();
  assert.equal(a.observe("ordinary", 10, "idle"), false);
  assert.equal(a.observe("voice", 0, "busy"), false);
  assert.equal(a.observe("ordinary", 11, "idle"), true);
  assert.equal(a.observe("voice", 11, "busy"), true);
  assert.equal(a.observe("voice", 11, "idle"), false);
  assert.equal(a.observe("ordinary", 12, "failed"), false);
  assert.equal(a.observe("ordinary", 12, "idle"), false);
  assert.equal(a.observe("voice", 13, "idle"), true);
});

test("tabs sharing a storage key play once per answer", async (t) => {
  const data = new Map<string, string>();
  const prior = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (k: string) => data.get(k), setItem: (k: string, v: string) => data.set(k, v) },
  });
  t.after(() => {
    if (prior) Object.defineProperty(globalThis, "localStorage", prior);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  let count = 0;
  const play = () => count++;
  await Promise.all([once("a", 4, play), once("a", 4, play)]);
  await once("a", 3, play);
  await once("a", 5, play);
  assert.equal(count, 2);
});

test("playback modes distinguish background and another session", () => {
  assert.equal(shouldPlay("always", false, true), true);
  assert.equal(shouldPlay("background", false, false), false);
  assert.equal(shouldPlay("background", true, true), true);
  assert.equal(shouldPlay("unfocused", false, true), false);
  assert.equal(shouldPlay("unfocused", false, false), true);
  assert.equal(shouldPlay("unfocused", true, true), true);
});
