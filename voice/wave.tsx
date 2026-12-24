import { useEffect, useRef } from "react";
import { levels, subscribeLevels, combined } from "./levels.ts";
import styles from "./voice.module.css";
export function Wave({ muted, open }: { muted: boolean; open: () => void }) {
  const strip = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    const bars = Array.from(el.querySelectorAll("i"));
    const trail = bars.map(() => combined({ You: 0, Pi: 0 }, false));
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    function paint() {
      const next = combined(levels(), muted);
      trail.shift();
      trail.push(next);
      bars.forEach((bar, i) => {
        const point = reduced.matches || next.value === 0 ? next : trail[i];
        const height = reduced.matches && point.value > 0 ? 0.48 : point.value;
        bar.dataset.side = point.side;
        bar.style.transform = `scaleY(${0.12 + 0.88 * height})`;
      });
    }
    paint();
    return subscribeLevels(paint);
  }, [muted]);
  return (
    <button
      type="button"
      className={styles.strip}
      ref={strip}
      onClick={open}
      aria-label={
        muted
          ? "Microphone muted · Open call controls"
          : "Open voice call controls and captions"
      }
      title={
        muted
          ? "Muted · Open call controls"
          : "You · green / Pi · purple · Open call controls"
      }
    >
      {muted && <span>Muted</span>}
      {Array.from({ length: 18 }, (_, i) => (
        <i key={i} />
      ))}
    </button>
  );
}
