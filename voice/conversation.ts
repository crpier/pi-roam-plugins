export type Activity =
  | "connecting"
  | "listening"
  | "thinking"
  | "working"
  | "speaking"
  | "reconnecting"
  | "failed"
  | "idle"
  | "user";
let activity: Activity = "idle";
const listeners = new Set<() => void>();
export const getActivity = () => activity;
export function subscribeActivity(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
export function setActivity(value: Activity) {
  if (activity === value) return;
  activity = value;
  for (const fn of listeners) fn();
}

// A turn is invalidated as soon as the user takes the floor. Provider generation,
// speaker playback and tool work can overlap; none alone means the floor is free.
export class Conversation {
  turn = 0;
  private user = false;
  private vad = false;
  private playing = false;
  private buffered = false;
  private thinking = false;
  private working = false;
  private waiting = false;
  private spoken = false;
  private quietUntil = 0;
  private closed = false;
  private inputTimer?: ReturnType<typeof setTimeout>;
  private outputTimer?: ReturnType<typeof setTimeout>;
  private waitTimer?: ReturnType<typeof setTimeout>;
  private ackTimer?: ReturnType<typeof setTimeout>;
  private playback?: (muted: boolean) => void;
  private acknowledge: () => void;
  constructor(
    playback: ((muted: boolean) => void) | undefined,
    acknowledge: () => void,
  ) {
    this.playback = playback;
    this.acknowledge = acknowledge;
  }
  private render() {
    if (this.closed || activity === "reconnecting") return;
    setActivity(
      this.user
        ? "user"
        : this.playing
          ? "speaking"
          : this.working
            ? "working"
            : this.thinking || this.waiting
              ? "thinking"
              : "listening",
    );
  }
  private quiet() {
    this.quietUntil = Date.now() + 1700;
  }
  // Live may only give transcript deltas. Realtime transcription, on the other
  // hand, can arrive *after* a response and must never cancel it.
  input(vad: boolean) {
    if (!this.user) {
      this.turn++;
      this.user = true;
      this.spoken = false;
      this.working = this.thinking = false;
      this.cancelWait();
      clearTimeout(this.ackTimer);
      clearTimeout(this.outputTimer);
      this.playing = this.buffered = false;
      this.playback?.(true);
    }
    this.vad ||= vad;
    clearTimeout(this.inputTimer);
    if (!this.vad) this.inputTimer = setTimeout(() => this.endInput(), 500);
    this.quiet();
    this.render();
  }
  endInput() {
    if (!this.user) return;
    this.user = this.vad = false;
    clearTimeout(this.inputTimer);
    this.playback?.(false);
    this.quiet();
    this.wait();
  }
  private cancelWait() {
    clearTimeout(this.waitTimer);
    this.waiting = false;
  }
  wait() {
    this.cancelWait();
    this.waiting = true;
    // A user may produce background noise that the model chooses not to answer.
    this.waitTimer = setTimeout(() => {
      this.waiting = false;
      this.render();
    }, 8000);
    this.waitTimer.unref?.();
    this.render();
  }
  response() {
    if (!this.vad) this.endInput();
    this.cancelWait();
    this.thinking = true;
    this.render();
  }
  finish(active: boolean) {
    this.thinking = active;
    this.quiet();
    this.render();
  }
  work(on: boolean) {
    if (on === this.working) return;
    this.working = on;
    clearTimeout(this.ackTimer);
    if (on && !this.spoken)
      this.ackTimer = setTimeout(() => {
        if (
          this.closed ||
          activity === "reconnecting" ||
          this.user ||
          this.playing ||
          this.spoken ||
          !this.working
        )
          return;
        this.spoken = true;
        this.acknowledge();
      }, 1500);
    this.render();
  }
  output(buffer = false) {
    if (this.user) return false;
    this.cancelWait();
    this.spoken = this.playing = true;
    this.buffered ||= buffer;
    clearTimeout(this.outputTimer);
    // Realtime WebRTC reports playout explicitly. Live may send only captions.
    this.outputTimer = setTimeout(
      () => this.silent(),
      this.buffered ? 60000 : 850,
    );
    this.outputTimer.unref?.();
    this.quiet();
    this.render();
    return true;
  }
  silent() {
    clearTimeout(this.outputTimer);
    this.playing = this.buffered = false;
    this.quiet();
    this.render();
  }
  canAnnounce() {
    return (
      !this.closed &&
      !this.user &&
      !this.playing &&
      !this.working &&
      !this.thinking &&
      !this.waiting &&
      Date.now() >= this.quietUntil
    );
  }
  close() {
    this.closed = true;
    this.turn++;
    clearTimeout(this.inputTimer);
    clearTimeout(this.outputTimer);
    clearTimeout(this.waitTimer);
    clearTimeout(this.ackTimer);
  }
}
