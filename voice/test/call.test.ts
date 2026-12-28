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
    let locks = 0,
      releases = 0;
    const offers: boolean[] = [];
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
    const peers: Peer[] = [];
    const added: boolean[] = [];
    class Peer {
      connectionState = "connected";
      onconnectionstatechange = () => {};
      constructor() {
        peers.push(this);
        channel.readyState = "open";
      }
      localDescription = { sdp: "v=0 offer" };
      createDataChannel() {
        return channel;
      }
      close() {
        closed = true;
      }
      addTrack(input: typeof track) {
        added.push(input.enabled);
      }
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
      document: Object.assign(new EventTarget(), {
        visibilityState: "visible",
      }),
      navigator: {
        mediaDevices: { getUserMedia: async () => stream },
        wakeLock: {
          request: async () => {
            locks++;
            return {
              release: async () => {
                releases++;
              },
            };
          },
        },
      },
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
        offers.push(offer.recovered);
        assert.equal(offer.sdp, "v=0 offer");
        return { sdp: "v=0 answer", error: "" };
      },
      {
        tuning: { retry: true, sensitivity: "high", pause: "long" },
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
    assert.equal(locks, 1);
    assert.deepEqual(offers, [false]);
    assert.doesNotMatch(messages.join(" "), /instructions/);
    call.mute(true);
    assert.equal(track.enabled, false);
    call.mute(false);
    assert.equal(track.enabled, true);
    if (engine === "realtime") {
      const vad = JSON.parse(messages[0]).session.audio.input.turn_detection;
      assert.equal(vad.threshold, 0.35);
      assert.equal(vad.silence_duration_ms, 900);
    }
    call.mute(true);
    peers[0].connectionState = "failed";
    peers[0].onconnectionstatechange();
    await tick();
    assert.deepEqual(added, [true, false]);
    assert.deepEqual(offers, [false, true]);
    peers[0].onconnectionstatechange();
    peers[1].connectionState = "disconnected";
    peers[1].onconnectionstatechange();
    call.close();
    peers[1].onconnectionstatechange();
    assert.equal(peers.length, 2);
    call.close();
    assert.ok(closed && track.stopped);
    assert.equal(locks, 1);
    assert.equal(releases, 1);
    assert.equal(channel.readyState, "closed");
  });
}
