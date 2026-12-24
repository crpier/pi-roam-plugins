import { test } from "node:test";
import assert from "node:assert/strict";
import { startCall } from "../call.ts";
import { setImmediate as tick } from "node:timers/promises";
for (const engine of ["live", "realtime"] as const) {
  test(`${engine}: simulated call starts, mutes and releases mic and channel on hangup`, async (t) => {
    const track = {
      enabled: true,
      stopped: false,
      stop() {
        this.stopped = true;
      },
    };
    const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
    let connected = false,
      closed = false;
    const messages: string[] = [];
    const channel = {
      send(message: string) {
        messages.push(message);
      },
      readyState: "open",
      close() {
        this.readyState = "closed";
      },
      onmessage: (_e: { data: string }) => {},
    };
    class Peer {
      localDescription = { sdp: "v=0 offer" };
      createDataChannel() {
        return channel;
      }
      close() {
        closed = true;
      }
      addTrack() {}
      createOffer() {}
      setLocalDescription() {}
      setRemoteDescription() {
        channel.onmessage({
          data: JSON.stringify({
            type: engine === "live" ? "session.started" : "session.created",
          }),
        });
      }
    }
    for (const [key, value] of Object.entries({
      window: new EventTarget(),
      Audio: class {
        pause() {}
      },
      RTCPeerConnection: Peer,
      navigator: { mediaDevices: { getUserMedia: async () => stream } },
    })) {
      const old = Object.getOwnPropertyDescriptor(globalThis, key);
      Object.defineProperty(globalThis, key, { configurable: true, value });
      t.after(() => {
        if (old) Object.defineProperty(globalThis, key, old);
        else Reflect.deleteProperty(globalThis, key);
      });
    }
    const call = startCall(
      { engine, model: "fake", voice: "marin" },
      async (offer) => {
        assert.equal(offer.sdp, "v=0 offer");
        return { sdp: "v=0 answer", error: "" };
      },
      {
        origin: "home-id",
        ready() {
          connected = true;
        },
        error: assert.fail,
        caption() {},
        execute: async () => null,
      },
    );
    await tick();
    assert.ok(connected);
    assert.match(messages[0], /home-id/);
    assert.match(messages[0], /any session/);
    call.mute(true);
    assert.equal(track.enabled, false);
    call.mute(false);
    assert.equal(track.enabled, true);
    call.close();
    call.close();
    assert.ok(closed && track.stopped);
    assert.equal(channel.readyState, "closed");
  });
}
