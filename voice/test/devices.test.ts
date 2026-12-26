import { test } from "node:test";
import assert from "node:assert/strict";
import {
  micConstraints,
  routeOutput,
  selectDevices,
  deviceDefaults,
  testInput,
} from "../devices.ts";
import { envelope, combined } from "../levels.ts";

test("audio routing honors exact choices, processing flags and private output errors", async (t) => {
  t.after(() => selectDevices(deviceDefaults));
  assert.equal(micConstraints().deviceId, undefined);
  await routeOutput({} as unknown as HTMLAudioElement);
  selectDevices({
    ...deviceDefaults,
    microphone: "input",
    speaker: "output",
    noiseSuppression: false,
  });
  assert.deepEqual(micConstraints(), {
    deviceId: { exact: "input" },
    echoCancellation: true,
    noiseSuppression: false,
    autoGainControl: true,
  });
  let destination = "";
  await routeOutput({
    async setSinkId(id: string) {
      destination = id;
    },
  } as unknown as HTMLAudioElement);
  assert.equal(destination, "output");
  await assert.rejects(
    routeOutput({
      async setSinkId() {
        throw Error("missing");
      },
    } as unknown as HTMLAudioElement),
    /missing/,
  );
});
test("cancelled mic test releases a synthetic stream even if permission resolves late", async (t) => {
  const pending = Promise.withResolvers<MediaStream>();
  let closed = false,
    stopped = false;
  for (const [name, value] of Object.entries({
    AudioContext: class {
      async resume() {}
      async close() {
        closed = true;
      }
    },
    navigator: { mediaDevices: { getUserMedia: () => pending.promise } },
  })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (old) Object.defineProperty(globalThis, name, old);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  const controller = new AbortController();
  const result = testInput(
    controller.signal,
    () => assert.fail(),
    () => assert.fail(),
  );
  await Promise.resolve();
  controller.abort();
  pending.resolve({
    getTracks: () => [
      {
        stop() {
          stopped = true;
        },
      },
    ],
  } as unknown as MediaStream);
  await result;
  assert.ok(stopped && closed);
});
test("adaptive meter rejects steady room noise, attacks quickly, decays smoothly and resists speaker flicker", () => {
  const sample = envelope();
  for (let i = 0; i < 150; i++) sample(0.012);
  assert.equal(sample(0.012), 0);
  const spike = sample(0.15);
  assert.ok(spike > 0.8);
  const release = sample(0);
  assert.ok(release > 0 && release < spike);
  assert.equal(combined({ You: 0.52, Pi: 0.5 }, false, "Pi").side, "Pi");
  assert.equal(combined({ You: 0.85, Pi: 0.5 }, false, "Pi").side, "You");
});
