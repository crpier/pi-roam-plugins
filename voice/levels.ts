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
function energy(samples: Float32Array) {
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.sqrt(sum / (samples.length || 1));
}
export function strength(samples: Float32Array) {
  const rms = energy(samples);
  return Math.min(1, Math.sqrt(Math.max(0, rms - 0.007) * 7));
}
// One envelope per stream, sampled every 40 ms. Learn steady background noise
// slowly, but never let a loud phrase raise the gate above quiet speech.
export function envelope() {
  let floor = 0.003,
    peak = 0.12,
    value = 0;
  return (rms: number) => {
    floor += (Math.min(0.018, rms) - floor) * (rms < floor ? 0.15 : 0.025);
    const signal = Math.max(0, rms - floor * 1.35);
    peak = Math.max(0.045, peak * 0.99, signal);
    const target = Math.sqrt(signal / peak);
    value += (target - value) * (target > value ? 0.9 : 0.24);
    return value < 0.025 ? 0 : value;
  };
}
export function tap(context: AudioContext, stream: MediaStream) {
  const source = context.createMediaStreamSource(stream),
    analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  source.connect(analyser);
  const samples = new Float32Array(analyser.fftSize),
    smooth = envelope();
  return () => {
    analyser.getFloatTimeDomainData(samples);
    return smooth(energy(samples));
  };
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
      next[side] = side === "You" && muted ? 0 : value;
    }
    if (next.You !== current.You || next.Pi !== current.Pi) publish(next);
  }, 40);
  return {
    attach(side: Side, stream: MediaStream) {
      try {
        taps.set(side, tap(context, stream));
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
export function combined(level: Levels, muted: boolean, previous?: string) {
  const mic = muted ? 0 : level.You;
  const value = Math.max(mic, level.Pi);
  if (
    mic > 0 &&
    level.Pi > 0 &&
    Math.abs(mic - level.Pi) < value * 0.14 &&
    (previous === "You" || previous === "Pi")
  )
    return { value, side: previous };
  return { value, side: value === 0 ? "idle" : mic > level.Pi ? "You" : "Pi" };
}
