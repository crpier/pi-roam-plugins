import { meter } from "./levels.ts";
import { Protocol, type Handlers } from "./protocol.ts";
import type { Options } from "./openai.ts";
type Broker = (
  offer: Options & { sdp: string },
) => Promise<{ sdp: string; error: string }>;
export function startCall(options: Options, broker: Broker, h: Handlers) {
  const trace = h.trace;
  const peer = new RTCPeerConnection({ bundlePolicy: "max-bundle" });
  const channel = peer.createDataChannel("oai-events");
  const audio = new Audio();
  audio.autoplay = true;
  const levels = meter();
  let mic: MediaStream | undefined,
    closed = false,
    ready = false;
  const timeout = setTimeout(() => fail("Voice startup timed out."), 35000);
  const protocol = new Protocol(
    options.engine,
    (event) => {
      const reason = (event as { type?: string }).type;
      try {
        if (channel.readyState !== "open") throw Error("Disconnected");
        channel.send(
          JSON.stringify({ ...event, event_id: crypto.randomUUID() }),
        );
        trace?.("provider.sent", { reason });
      } catch (e) {
        trace?.("provider.send_failed", { reason });
        throw e;
      }
    },
    {
      ...h,
      ready: () => {
        if (!closed) {
          clearTimeout(timeout);
          ready = true;
          h.ready();
        }
      },
    },
  );
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timeout);
    protocol.close();
    levels?.close();
    mic?.getTracks().forEach((t) => t.stop());
    audio.pause();
    audio.srcObject = null;
    channel.close();
    peer.close();
    window.removeEventListener("pagehide", close);
  }
  function fail(reason: string) {
    if (!closed) {
      close();
      h.error(reason);
    }
  }
  window.addEventListener("pagehide", close);
  channel.onmessage = (e) => {
    try {
      if (typeof e.data === "string") protocol.accept(e.data);
      else trace?.("provider.invalid");
    } catch {
      trace?.("provider.invalid");
      fail("Voice event processing failed.");
    }
  };
  channel.onopen = () => trace?.("channel.open");
  channel.onclose = () => {
    trace?.("channel.close");
    fail("Call ended.");
  };
  channel.onerror = () => {
    trace?.("channel.error");
    fail("Voice channel failed.");
  };
  peer.oniceconnectionstatechange = () =>
    trace?.("rtc.ice", { reason: peer.iceConnectionState });
  peer.onconnectionstatechange = () => {
    trace?.("rtc.state", { reason: peer.connectionState });
    if (["closed", "failed", "disconnected"].includes(peer.connectionState))
      fail("Voice disconnected. Start a new call.");
  };
  peer.ontrack = (e) => {
    if (!closed) {
      trace?.("speaker.track");
      const stream = new MediaStream([e.track]);
      audio.srcObject = stream;
      levels?.attach("Pi", stream);
      void audio
        .play()
        .then(() => trace?.("speaker.play"))
        .catch(() => {
          trace?.("speaker.failed");
          fail("Allow browser audio playback and try again.");
        });
    }
  };
  async function connect() {
    try {
      trace?.("mic.request");
      mic = await navigator.mediaDevices.getUserMedia({
        video: false,
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (e) {
      trace?.("mic.denied", {
        reason: e instanceof Error ? e.name : "unknown",
      });
      return fail(
        "Microphone unavailable. Use HTTPS or localhost and allow microphone access.",
      );
    }
    if (closed) {
      mic.getTracks().forEach((t) => t.stop());
      return;
    }
    trace?.("mic.ready");
    levels?.attach("You", mic);
    for (const track of mic.getTracks()) {
      track.onended = () => fail("Microphone disconnected.");
      peer.addTrack(track, mic);
    }
    await peer.setLocalDescription(await peer.createOffer());
    if (closed) return;
    trace?.("rtc.offer");
    const started = performance.now();
    trace?.("broker.request");
    const answer = await broker({
      ...options,
      sdp: peer.localDescription!.sdp,
    });
    if (closed) return;
    trace?.(answer.error ? "broker.failed" : "broker.answer", {
      ms: Math.round(performance.now() - started),
      status: answer.error
        ? Number(/^OpenAI (\d{3})/.exec(answer.error)?.[1] ?? 0)
        : undefined,
    });
    if (answer.error) return fail(answer.error);
    await peer.setRemoteDescription({ type: "answer", sdp: answer.sdp });
    trace?.("rtc.answer");
  }
  void connect().catch((e) => {
    trace?.("rtc.failed", { reason: e instanceof Error ? e.name : "unknown" });
    fail("Could not start WebRTC. Check connection and try again.");
  });
  return {
    close,
    mute(on: boolean) {
      trace?.("call.mute", { muted: Number(on) });
      levels?.mute(on);
      mic?.getAudioTracks().forEach((t) => {
        t.enabled = !on;
      });
    },
    announce(title: string, text: string) {
      return (
        ready &&
        !closed &&
        channel.readyState === "open" &&
        protocol.announce(title, text)
      );
    },
  };
}
