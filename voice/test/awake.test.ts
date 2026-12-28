import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate as tick } from "node:timers/promises";
import { keepAwake } from "../awake.ts";

test("phone: only hold screen while visible; ignore denial and release even a late grant", async () => {
  const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const change = (state: string) => {
    page.visibilityState = state;
    page.dispatchEvent(new Event("visibilitychange"));
  };
  let requests = 0,
    releases = 0;
  const close = keepAwake(
    page as Document,
    {
      async request(type) {
        assert.equal(type, "screen");
        if (++requests === 1) throw Error("denied");
        return {
          release: async () => {
            releases++;
          },
        } as WakeLockSentinel;
      },
    } as WakeLock,
  );
  await tick();
  assert.equal(requests, 1);
  change("hidden");
  change("visible");
  change("visible");
  await tick();
  assert.equal(requests, 2);
  change("hidden");
  assert.equal(releases, 1);
  change("visible");
  close();
  await tick();
  change("visible");
  assert.equal(requests, 3);
  assert.equal(releases, 2);
});
