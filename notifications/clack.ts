// A voice delegation is also a normal session answer. Use one signal for both,
// never a second sound when the live model eventually speaks the update.
export class Answers {
  private seen = new Map<string, number>();

  observe(id: string, at: number, run: string) {
    const last = this.seen.get(id);
    if (last !== undefined && at <= last) return false;
    this.seen.set(id, at);
    return last !== undefined && run !== "failed" && run !== "stopped";
  }
}

export function clack(ctx: AudioContext, level: number) {
  if (level <= 0) return;
  const start = ctx.currentTime + 0.015;
  const noise = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.05), ctx.sampleRate);
  const samples = noise.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  for (const offset of [0, 0.068]) {
    const t = start + offset;
    function envelope(volume: number, duration: number) {
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(volume * level, t + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.0001 * level, t + duration);
      gain.connect(ctx.destination);
      return gain;
    }
    const click = ctx.createBufferSource();
    click.buffer = noise;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.Q.value = 1.3;
    filter.frequency.setValueAtTime(offset ? 2950 : 1800, t);
    filter.frequency.exponentialRampToValueAtTime(900, t + 0.049);
    click.connect(filter).connect(envelope(0.65, 0.049));
    click.start(t);
    const key = ctx.createOscillator();
    key.type = "triangle";
    key.frequency.setValueAtTime(offset ? 680 : 310, t);
    key.frequency.exponentialRampToValueAtTime(240, t + 0.06);
    key.connect(envelope(0.36, 0.06));
    key.start(t);
    key.stop(t + 0.065);
  }
}

export async function once(key: string, at: number, play: () => void) {
  const deliver = () => {
    try {
      if (Number(localStorage.getItem(key)) >= at) return;
      localStorage.setItem(key, String(at));
    } catch { /* Storage blocked: still play in this tab. */ }
    play();
  };
  if (navigator.locks) await navigator.locks.request(key, deliver);
  else deliver();
}

export function keyboard(person: string) {
  let ctx: AudioContext | undefined;
  function unlock() {
    if (typeof AudioContext === "undefined") return;
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});
  }
  window.addEventListener("pointerdown", unlock);
  window.addEventListener("keydown", unlock);
  return {
    play(id: string, at: number, level: number) {
      if (ctx?.state !== "running") return;
      void once(`crpier.notifications.clack:${person}:${id}`, at, () => {
        if (ctx?.state === "running") clack(ctx, level);
      }).catch(() => {});
    },
    close() {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
      void ctx?.close();
    },
  };
}

export type Mode = "always" | "background" | "unfocused";
export function shouldPlay(mode: Mode, background: boolean, selected: boolean) {
  return mode === "always" || background || (mode === "unfocused" && !selected);
}
