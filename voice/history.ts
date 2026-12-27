export type Line = { role: "You" | "Pi"; text: string; at: number };
export type Task = { session: string; request: string; at: number };
export type Transcript = {
  id: string;
  origin: string;
  lines: Line[];
  tasks: Task[];
  revision: number;
  state: "partial" | "ended" | "interrupted" | "limit";
};
export type Hit = { id: string; snippet: string; state: Transcript["state"] };
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
export const validId = (id: string) =>
  /^\d{13}:/.test(id) && uuid.test(id.slice(14));
export function parse(raw: string): Transcript {
  const t: Transcript = JSON.parse(raw);
  const time = (v: number) => Number.isSafeInteger(v) && v >= 0;
  if (
    !validId(t.id) ||
    (t.origin !== "" && !uuid.test(t.origin)) ||
    !time(t.revision) ||
    !["partial", "ended", "interrupted", "limit"].includes(t.state) ||
    !Array.isArray(t.lines) ||
    !Array.isArray(t.tasks) ||
    !t.lines.every(
      (l) =>
        ["You", "Pi"].includes(l.role) &&
        typeof l.text === "string" &&
        time(l.at),
    ) ||
    !t.tasks.every(
      (x) => uuid.test(x.session) && uuid.test(x.request) && time(x.at),
    )
  )
    throw Error("Invalid captions");
  return t;
}
export function match(t: Transcript, q: string): Hit | undefined {
  const query = q.trim().toLowerCase();
  const candidates = [
    ...t.lines.map((l) => l.text),
    t.id.slice(14),
    ...t.tasks.map((x) => x.request),
  ];
  for (const value of candidates) {
    const index = value.toLowerCase().indexOf(query);
    if (index >= 0)
      return {
        id: t.id,
        state: t.state,
        snippet: value.slice(Math.max(0, index - 36), index + 100),
      };
  }
}
// Absolute snapshots make retries idempotent and preserve the partial prefix
// after a lost connection. No storage of audio, tool payloads or diagnostics.
export function capture(
  trace: string,
  origin: string,
  write: (snapshot: string) => Promise<boolean>,
  warn: () => void,
) {
  const start = Date.now();
  const doc: Transcript = {
    id: `${start}:${trace}`,
    origin,
    lines: [],
    tasks: [],
    revision: 0,
    state: "partial",
  };
  const elapsed = () => Math.max(0, Date.now() - start);
  let timer: ReturnType<typeof setTimeout> | undefined,
    chain = Promise.resolve(),
    last = -10000,
    units = 0;
  function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (!doc.lines.length && !doc.tasks.length) return chain;
    doc.revision++;
    const raw = JSON.stringify(doc);
    chain = chain.then(async () => {
      for (let n = 0; n < 2; n++) {
        try {
          if (await write(raw)) return;
        } catch {}
      }
      warn();
    });
    return chain;
  }
  function room(n: number) {
    if (doc.state !== "partial") return false;
    if (units + n > 150000) {
      doc.state = "limit";
      warn();
      void flush();
      return false;
    }
    units += n;
    return true;
  }
  function schedule() {
    timer ??= setTimeout(() => void flush(), 2000);
  }
  return {
    flush,
    snapshot: (): Transcript => structuredClone(doc),
    caption(role: Line["role"], text: string) {
      if (typeof text !== "string" || !text) return;
      const at = elapsed(),
        line = doc.lines.at(-1),
        merge = line?.role === role && at - last < 1800;
      if (!room(JSON.stringify(text).length - 2 + (merge ? 0 : 80))) return;
      if (merge) line.text += text;
      else doc.lines.push({ role, text, at });
      last = at;
      schedule();
    },
    task(session: string, request: string) {
      if (!room(160)) return;
      doc.tasks.push({ session, request, at: elapsed() });
      void flush();
    },
    end(interrupted = false) {
      if (doc.state === "partial") {
        doc.state = interrupted ? "interrupted" : "ended";
        return flush();
      }
      return chain;
    },
  };
}
