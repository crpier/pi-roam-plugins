import { tap } from "./levels.ts";

export const deviceDefaults = {
  microphone: "",
  speaker: "",
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};
export type DevicePreferences = typeof deviceDefaults;
let selected = deviceDefaults;
export function selectDevices(next: DevicePreferences) {
  selected = next;
}

export function micConstraints(): MediaTrackConstraints {
  const { microphone, echoCancellation, noiseSuppression, autoGainControl } =
    selected;
  return {
    echoCancellation,
    noiseSuppression,
    autoGainControl,
    ...(microphone ? { deviceId: { exact: microphone } } : {}),
  };
}

// Never send speech to a different device when a selected private output is unavailable.
export async function routeOutput(audio: HTMLAudioElement): Promise<void> {
  if (selected.speaker) await audio.setSinkId(selected.speaker);
}

// A local-only, bounded test. Never publishes samples to the in-call meter.
export async function testInput(
  signal: AbortSignal,
  ready: () => void,
  show: (level: number) => void,
): Promise<void> {
  if (signal.aborted) return;
  const context = new AudioContext();
  let stream: MediaStream | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  const close = () => {
    clearInterval(timer);
    stream?.getTracks().forEach((track) => track.stop());
    void context.close().catch(() => {});
  };
  signal.addEventListener("abort", close, { once: true });
  try {
    await context.resume();
    if (signal.aborted) return;
    stream = await navigator.mediaDevices.getUserMedia({
      audio: micConstraints(),
      video: false,
    });
    if (signal.aborted) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    const sample = tap(context, stream);
    ready();
    timer = setInterval(() => show(sample()), 40);
  } catch (err) {
    signal.removeEventListener("abort", close);
    if (!signal.aborted) {
      close();
      throw err;
    }
  }
}
