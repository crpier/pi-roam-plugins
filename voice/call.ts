import { keepAwake } from "./awake.ts";
import { recovery } from "./recovery.ts";
import { micConstraints, routeOutput } from "./devices.ts";
import { setActivity } from "./conversation.ts";
import { meter } from "./levels.ts";
import { Protocol, type Handlers } from "./protocol.ts";
import type { Options } from "./openai.ts";
type Broker = (
  offer: Options & { sdp: string; recovered: boolean },
) => Promise<{ sdp: string; error: string }>;
export function startCall(
  options: Options,
  broker: Broker,
  h: Handlers & { resumed?(): void; replacing?(): void; ended?(): void },
) {
  let releaseScreen: (() => void) | undefined;
  let stopped = false,
    muted = false,
    reconnecting = false,
    replaced = false;
  let connection: ReturnType<typeof transport> | undefined;
  const policy = recovery({
    waiting() {
      reconnecting = true;
      h.trace?.("rtc.wait");
      setActivity("reconnecting");
    },
    resumed() {
      reconnecting = false;
      h.trace?.("rtc.resumed");
      h.resumed?.();
      setActivity("listening");
    },
    replace() {
      if (h.tuning?.retry === false) {
        fail("Voice disconnected. Start a new call.");
        return;
      }
      replaced = true;
      connection?.close();
      h.trace?.("rtc.replace", { retry: 1 });
      h.replacing?.();
      try {
        open();
      } catch {
        fail("Voice disconnected. Start a new call.");
      }
    },
    exhausted() {
      fail("Voice disconnected. Start a new call.");
    },
  });
  function close() {
    if (stopped) return;
    stopped = true;
    releaseScreen?.();
    policy.stop();
    connection?.close();
    setActivity("idle");
    window.removeEventListener("pagehide", leave);
  }
  function leave() {
    close();
    h.ended?.();
  }
  function fail(reason: string) {
    if (stopped) return;
    close();
    setActivity("failed");
    h.error(reason);
  }
  function open() {
    connection = transport(
      options,
      (offer) => broker({ ...offer, recovered: replaced }),
      {
        ...h,
        error: fail,
        ready() {
          if (stopped) return;
          if (typeof document !== "undefined")
            releaseScreen ??= keepAwake(document, navigator.wakeLock);
          reconnecting = false;
          setActivity("listening");
          h.ready();
        },
      },
      muted,
      policy,
    );
  }
  setActivity("connecting");
  try {
    open();
  } catch (e) {
    close();
    throw e;
  }
  window.addEventListener("pagehide", leave);
  return {
    close,
    mute(on: boolean) {
      muted = on;
      connection?.mute(on);
    },
    refresh(context: string) {
      return (
        !stopped && !reconnecting && !!connection?.refresh(context, replaced)
      );
    },
    announce(title: string, text: string) {
      return !stopped && !reconnecting && !!connection?.announce(title, text);
    },
  };
}
function transport(
  options: Options,
  broker: (offer: Options & { sdp: string }) => ReturnType<Broker>,
  h: Handlers,
  initiallyMuted: boolean,
  policy: ReturnType<typeof recovery>,
) {
  let muted = initiallyMuted;
  const trace = h.trace;
  const peer = new RTCPeerConnection({ bundlePolicy: "max-bundle" });
  const channel = peer.createDataChannel("oai-events");
  const audio = new Audio();
  audio.autoplay = false;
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
      playback(on) {
        audio.muted = on;
      },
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
  }
  function fail(reason: string) {
    if (!closed) {
      close();
      h.error(reason);
    }
  }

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
    if (closed) return;
    trace?.("channel.close");
    if (ready && ["disconnected", "failed"].includes(peer.connectionState))
      return policy.lost();
    fail("Call ended.");
  };
  channel.onerror = () => {
    if (closed) return;
    trace?.("channel.error");
    if (ready) return policy.lost();
    fail("Voice channel failed.");
  };
  peer.oniceconnectionstatechange = () =>
    trace?.("rtc.ice", { reason: peer.iceConnectionState });
  peer.onconnectionstatechange = () => {
    if (closed) return;
    trace?.("rtc.state", { reason: peer.connectionState });
    if (ready) policy.state(peer.connectionState);
    if (
      peer.connectionState === "closed" ||
      (!ready && peer.connectionState === "failed")
    )
      fail("Voice disconnected. Start a new call.");
  };
  peer.ontrack = (e) => {
    if (!closed) {
      trace?.("speaker.track");
      const stream = new MediaStream([e.track]);
      void routeOutput(audio)
        .then(
          async () => {
            if (closed) return;
            audio.srcObject = stream;
            levels?.attach("Pi", stream);
            await audio.play();
            trace?.("speaker.play");
          },
          () => fail("Selected speaker unavailable. Check Settings → Voice."),
        )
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
        audio: micConstraints(),
      });
    } catch (e) {
      trace?.("mic.denied", {
        reason: e instanceof Error ? e.name : "unknown",
      });
      return fail("Mic unavailable. Allow mic access over HTTPS or localhost.");
    }
    if (closed) {
      mic.getTracks().forEach((t) => t.stop());
      return;
    }
    trace?.("mic.ready");
    levels?.attach("You", mic);
    levels?.mute(muted);
    for (const track of mic.getTracks()) {
      track.enabled = !muted;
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
      muted = on;
      trace?.("call.mute", { muted: Number(on) });
      levels?.mute(on);
      mic?.getAudioTracks().forEach((t) => {
        t.enabled = !on;
      });
    },
    refresh(context: string, recovered: boolean) {
      if (!ready || closed || channel.readyState !== "open") return false;
      protocol.refresh(context, recovered);
      return true;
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
