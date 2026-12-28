import { filler } from "./filler.ts";
export type Line = {
  role: "You" | "Pi";
  status?: "final" | "partial" | "interrupted";
  text: string;
  at: number;
};
export type Task = { session: string; request: string; at: number };
export type Transcript = {
  id: string;
  origin: string;
  conversation?: string;
  delivery?: { from: number; through: number };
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
    (t.conversation !== undefined &&
      (!t.origin ||
        typeof t.conversation !== "string" ||
        !/^[1-9][0-9]{0,19}$/.test(t.conversation))) ||
    (t.delivery !== undefined &&
      (!t.conversation ||
        !time(t.delivery.from) ||
        !time(t.delivery.through) ||
        t.delivery.from > t.delivery.through ||
        t.delivery.through > t.lines.length)) ||
    !t.lines.every(
      (l) =>
        ["You", "Pi"].includes(l.role) &&
        (l.status === undefined ||
          ["partial", "final", "interrupted"].includes(l.status)) &&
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
  conversation?: string,
  live = false,
) {
  const start = Date.now();
  const doc: Transcript = {
    id: `${start}:${trace}`,
    origin,
    conversation,
    lines: [],
    tasks: [],
    revision: 0,
    state: "partial",
  };
  const elapsed = () => Math.max(0, Date.now() - start);
  let timer: ReturnType<typeof setTimeout> | undefined,
    quiet: ReturnType<typeof setTimeout> | undefined,
    chain = Promise.resolve(),
    last = -10000,
    units = 0,
    delivered = 0,
    sealed = 0;
  // Never edit a native chat entry after acknowledgement. If ASR revises a
  // partial already committed during a long wait, retain an explicit correction.
  const keyed = new Map<string, number>();
  function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (!doc.lines.length && !doc.tasks.length) return chain;
    // Keep ASR's working indices intact. Only the filtered, sealed prefix
    // determines durable IDs, including on retries and delayed corrections.
    let through = 0;
    const lines = doc.lines.filter((line, i) => {
      if (filler(line.role, line.text)) return false;
      if (i < sealed) through++;
      return true;
    });
    if (!lines.length && !doc.tasks.length && !doc.revision) return chain;
    doc.revision++;
    const snapshot = structuredClone({ ...doc, lines });
    chain = chain.then(async () => {
      if (conversation) snapshot.delivery = { from: delivered, through };
      const raw = JSON.stringify(snapshot);
      for (let n = 0; n < 2; n++) {
        try {
          if (await write(raw)) {
            delivered = through;
            return;
          }
        } catch {}
      }
      warn();
    });
    return chain;
  }
  function seal(status: NonNullable<Line["status"]>) {
    clearTimeout(quiet);
    while (sealed < doc.lines.length) {
      const line = doc.lines[sealed++]!;
      line.status ??= status;
    }
  }
  function room(n: number) {
    if (doc.state !== "partial") return false;
    if (units + n > 150000) {
      doc.state = "limit";
      seal("partial");
      warn();
      void flush();
      return false;
    }
    units += n;
    return true;
  }
  function schedule() {
    timer ??= setTimeout(() => void flush(), 2000);
    if (conversation) {
      clearTimeout(quiet);
      quiet = setTimeout(
        () => {
          seal(live ? "final" : "partial");
          void flush();
        },
        live ? 1500 : 2400,
      );
    }
  }
  function finish(
    role: Line["role"],
    status: NonNullable<Line["status"]>,
    key?: string,
    final?: string,
  ) {
    if (!conversation || doc.state !== "partial") return;
    let index = key
      ? keyed.get(key)
      : doc.lines.findLastIndex((l) => l.role === role && !l.status);
    if (index !== undefined && index < sealed && key && final) {
      const earlier = doc.lines[index]!;
      if (earlier.status !== "partial" || earlier.text === final) return;
      final = `Correction to caption ${doc.lines.slice(0, index + 1).filter((l) => !filler(l.role, l.text)).length}: ${final}`;
      index = undefined;
    }
    if (index === undefined && final && key) {
      if (!room(100)) return;
      index = doc.lines.length;
      keyed.set(key, index);
      doc.lines.push({ role, text: "", at: elapsed() });
    }
    if (index === undefined || index < sealed) return;
    const line = doc.lines[index];
    if (!line || line.status) return;
    if (final) {
      if (
        !room(
          Math.max(
            0,
            JSON.stringify(final).length - JSON.stringify(line.text).length,
          ),
        )
      )
        return;
      line.text = final;
    }
    line.status = status;
    while (doc.lines[sealed]?.status) sealed++;
    if (sealed === doc.lines.length) clearTimeout(quiet);
    void flush();
  }
  return {
    flush,
    finish,
    checkpoint() {
      if (doc.state === "partial" && sealed < doc.lines.length) {
        seal("partial");
        return flush();
      }
      return chain;
    },
    caption(role: Line["role"], text: string, key?: string) {
      if (typeof text !== "string" || !text || doc.state !== "partial") return;
      const at = elapsed();
      if (
        live &&
        conversation &&
        doc.lines.at(-1)?.role !== role &&
        sealed < doc.lines.length
      ) {
        seal("final");
        void flush();
      }
      const index = key ? keyed.get(key) : undefined;
      if (index !== undefined && (index < sealed || doc.lines[index]?.status))
        return;
      const line = index === undefined ? doc.lines.at(-1) : doc.lines[index];
      const merge =
        index !== undefined ||
        (!key && line?.role === role && !line.status && at - last < 1800);
      if (!room(JSON.stringify(text).length - 2 + (merge ? 0 : 100))) return;
      if (merge && line) line.text += text;
      else {
        if (key) keyed.set(key, doc.lines.length);
        doc.lines.push({ role, text, at });
      }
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
        seal(interrupted ? "interrupted" : "partial");
        return flush();
      }
      return chain;
    },
  };
}
