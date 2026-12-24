// A tap on each WebRTC stream. Never connect either analyser to speakers or store audio.
export type Side = "You" | "Pi";
export type Levels = Record<Side, number>;
const silent: Levels = { You: 0, Pi: 0 };
let current: Levels = silent;
const listeners = new Set<() => void>();
export const levels = () => current;
export function subscribeLevels(f: () => void) {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}
function publish(next: Levels) {
  current = next;
  for (const listener of listeners) listener();
}
export function strength(samples: Float32Array) {
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  const rms = Math.sqrt(sum / (samples.length || 1));
  return Math.min(1, Math.sqrt(Math.max(0, rms - 0.007) * 7));
}
export function meter() {
  let context: AudioContext | undefined;
  const taps = new Map<Side, () => number>();
  let muted = false;
  try {
    context = new AudioContext();
    void context.resume().catch(() => {});
  } catch {
    return undefined;
  }
  const timer = setInterval(() => {
    const next = { ...current };
    for (const side of ["You", "Pi"] as const) {
      const value = taps.get(side)?.() ?? 0;
      next[side] =
        side === "You" && muted ? 0 : Math.max(value, current[side] * 0.79);
      if (next[side] < 0.025) next[side] = 0;
    }
    if (next.You !== current.You || next.Pi !== current.Pi) publish(next);
  }, 40);
  return {
    attach(side: Side, stream: MediaStream) {
      try {
        const source = context.createMediaStreamSource(stream),
          analyser = context.createAnalyser();
        analyser.fftSize = 1024;
        source.connect(analyser);
        const samples = new Float32Array(analyser.fftSize);
        taps.set(side, () => {
          analyser.getFloatTimeDomainData(samples);
          return strength(samples);
        });
      } catch {
        /* Unsupported metering must not block a call. */
      }
    },
    mute(value: boolean) {
      muted = value;
      if (value) publish({ ...current, You: 0 });
    },
    close() {
      clearInterval(timer);
      taps.clear();
      publish(silent);
      void context.close().catch(() => {});
    },
  };
}
// A single amplitude envelope. Colour records the dominant speaker at each sample.
export function combined(level: Levels, muted: boolean) {
  const mic = muted ? 0 : level.You;
  const value = Math.max(mic, level.Pi);
  return { value, side: value === 0 ? "idle" : mic > level.Pi ? "You" : "Pi" };
}
