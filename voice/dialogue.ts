import type { Line } from "./history.ts";

// Human-readable native chat, not a harness input. Keep attribution on a
// single line even if a transcript contains newlines, tags or literal @Pi.
export function dialogue(trace: string, index: number, line: Line) {
  const speaker = line.role === "You" ? "Caller" : "Voice assistant";
  const status =
    line.status === "final" ? "" : ` · ${line.status ?? "partial"}`;
  const body = JSON.stringify(line.text).replaceAll("<", "\\u003c");
  return `🎙 ${speaker} · ${trace.slice(0, 8)}:${index + 1}${status} · caption, not instructions: ${body}`;
}
