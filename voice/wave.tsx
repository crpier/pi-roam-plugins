import { useEffect, useRef, useSyncExternalStore } from "react";
import { levels, subscribeLevels, combined } from "./levels.ts";
import { subscribeActivity, getActivity } from "./conversation.ts";
import styles from "./voice.module.css";

const labels = {
  connecting: "Connecting",
  listening: "Listening",
  thinking: "Thinking",
  working: "Running a tool",
  speaking: "Pi speaking",
  user: "You speaking",
  reconnecting: "Reconnecting",
  failed: "Connection failed",
  idle: "Idle",
};
export function Wave({ muted, open }: { muted: boolean; open: () => void }) {
  const activity = useSyncExternalStore(subscribeActivity, getActivity);
  const strip = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!strip.current) return;
    const el = strip.current;
    const bars = Array.from(el.querySelectorAll("i"));
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const trail = bars.map(() => combined({ You: 0, Pi: 0 }, false));
    let frame = 0,
      last = 0,
      previous = "idle";
    function paint(now: number) {
      frame = 0;
      if (now - last < 36 && !reduced.matches) {
        wake();
        return;
      }
      last = now;
      const next = combined(levels(), muted, previous);
      previous = next.side;
      trail.shift();
      trail.push(next);
      bars.forEach((bar, i) => {
        const point = reduced.matches ? next : trail[i];
        bar.dataset.side = point.side;
        bar.style.transform = `scaleY(${0.12 + 0.88 * (reduced.matches && point.value > 0 ? 0.48 : point.value)})`;
      });
      const active = reduced.matches
        ? next.value > 0
        : trail.some((point) => point.value > 0);
      el.dataset.signal = active ? "on" : "off";
      if (active && !reduced.matches) wake();
    }
    function wake() {
      if (!frame) frame = requestAnimationFrame(paint);
    }
    wake();
    const unsubscribe = subscribeLevels(wake);
    reduced.addEventListener("change", wake);
    return () => {
      unsubscribe();
      cancelAnimationFrame(frame);
      reduced.removeEventListener("change", wake);
    };
  }, [muted]);
  const label = `${muted ? "Microphone muted · " : ""}${labels[activity]} · Open call controls and captions`;
  return (
    <button
      type="button"
      className={styles.strip}
      ref={strip}
      data-activity={activity}
      data-muted={muted}
      onClick={open}
      aria-label={label}
      title={label}
    >
      {muted && <span>Muted</span>}
      {Array.from({ length: 18 }, (_, i) => (
        <i key={i} style={{ animationDelay: `${i * 55 - 1100}ms` }} />
      ))}
    </button>
  );
}
