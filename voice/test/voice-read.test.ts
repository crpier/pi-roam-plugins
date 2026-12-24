import { test } from "node:test";
import assert from "node:assert/strict";
import { Protocol } from "../protocol.ts";
import { Control } from "../control.ts";
import { roamFeed } from "../roam.ts";
import { strength, meter, levels } from "../levels.ts";
import { setTimeout as delay } from "node:timers/promises";
test("Live read routes even if IDs are missing on individual events, across multiple pages of tool work", async () => {
  const calls: number[] = [],
    logs: string[] = [],
    sent: any[] = [];
  const reader = {
    entries: async ({
      maxEntry = 124,
      limit,
    }: {
      maxEntry?: number;
      limit: number;
    }) => {
      calls.push(maxEntry);
      const start = Math.max(1, maxEntry - limit + 1);
      return {
        items: Array.from({ length: maxEntry - start + 1 }, (_, i) => ({
          id: i + start,
          model: [
            i + start === 1
              ? {
                  role: "assistant",
                  content: [{ type: "text", text: "final answer" }],
                  stopReason: "stop",
                }
              : {
                  role: "toolResult",
                  content: [{ type: "text", text: "private tool output" }],
                },
          ],
        })),
        more: start > 1,
      };
    },
  };
  const channel = {
    ...roamFeed({ can: { read: reader } } as never, {} as never),
    stop: async () => {},
  };
  const c = new Control(
    {
      threads: () => [{ id: "home", title: "Starting thread" }],
      current: () => "another",
      channel: async () => channel,
      log: (line) => logs.push(line),
      confirm: async () => false,
      open() {},
      create: async () => "",
    },
    "home",
  );
  const p = new Protocol("live", (x) => sent.push(x), {
    execute: (call) => c.execute(call),
    caption() {},
    error: assert.fail,
    ready() {},
  });
  function push(event: object, delegation_id?: string) {
    p.accept(JSON.stringify({ type: "response.event", delegation_id, event }));
  }
  push({ type: "response.created", response: { id: "r" } }, "d");
  push(
    {
      type: "response.output_item.done",
      item: {
        type: "function_call",
        name: "read_thread",
        call_id: "abc",
        arguments: "{}",
      },
    },
    "d",
  );
  push({ type: "response.completed", response: { id: "r", output: [] } });
  await p.settled();
  assert.deepEqual(calls, [124, 84, 44, 4]);
  assert.match(logs[0], /Starting thread/);
  assert.match(sent[0].item.output, /final answer/);
  assert.doesNotMatch(sent[0].item.output, /private tool output/);
  assert.equal(sent[1].type, "response.create");
});
test("independent level taps, mute and cleanup, using synthetic measurements only", async (t) => {
  assert.equal(strength(new Float32Array(20)), 0);
  const before = Object.getOwnPropertyDescriptor(globalThis, "AudioContext");
  let closed = false;
  class Stub {
    resume() {
      return Promise.resolve();
    }
    close() {
      closed = true;
      return Promise.resolve();
    }
    createMediaStreamSource(stream: { level: number }) {
      return {
        connect: (a: { signal: number }) => {
          a.signal = stream.level;
        },
      };
    }
    createAnalyser() {
      return {
        signal: 0,
        getFloatTimeDomainData(samples: Float32Array) {
          samples.fill(this.signal);
        },
      };
    }
  }
  Object.defineProperty(globalThis, "AudioContext", {
    value: Stub,
    configurable: true,
  });
  t.after(() => {
    if (before) Object.defineProperty(globalThis, "AudioContext", before);
    else Reflect.deleteProperty(globalThis, "AudioContext");
  });
  const m = meter()!;
  try {
    m.attach("You", { level: 0.1 } as never);
    m.attach("Pi", { level: 0.03 } as never);
    await delay(80);
    assert.ok(levels().You > levels().Pi && levels().Pi > 0);
    m.mute(true);
    assert.equal(levels().You, 0);
    assert.ok(levels().Pi > 0);
  } finally {
    m.close();
  }
  assert.ok(closed);
  assert.deepEqual(levels(), { You: 0, Pi: 0 });
});

test("one waveform follows the louder direction; muting suppresses only the microphone", async () => {
  const { combined } = await import("../levels.ts");
  assert.deepEqual(combined({ You: 0.8, Pi: 0.2 }, false), {
    side: "You",
    value: 0.8,
  });
  assert.deepEqual(combined({ You: 0.8, Pi: 0.2 }, true), {
    side: "Pi",
    value: 0.2,
  });
  assert.deepEqual(combined({ You: 0.1, Pi: 0.7 }, false), {
    side: "Pi",
    value: 0.7,
  });
  assert.deepEqual(combined({ You: 0.8, Pi: 0 }, true), {
    side: "idle",
    value: 0,
  });
});
