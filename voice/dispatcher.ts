export type Thread = { id: string; title: string };
export type Delivery = "steer" | "queue";
export type Message = { id: number; role: "user" | "assistant"; text: string };
export type Feed = {
  history(): Promise<Message[]>; // chronological, final answers only for assistant
  submit(text: string, delivery: Delivery, requestId: string): Promise<void>;
};
const normalize = (s: string) =>
  s.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");

// One instance per call. Only resolve thread IDs supplied by Pi.
export class Dispatcher {
  private threads: () => Thread[];
  private feed: (id: string) => Feed;
  private sends = new Map<
    string,
    { signature: string; result: Promise<Thread> }
  >();
  private watches = new Map<string, Set<string>>();
  private heard = new Map<string, Set<number>>();
  constructor(threads: () => Thread[], feed: (id: string) => Feed) {
    this.threads = threads;
    this.feed = feed;
  }
  search(query = "") {
    const words = normalize(query).split(" ");
    return this.threads().filter((t) =>
      words.every((w) => normalize(t.title).includes(w)),
    );
  }
  resolve(query: string) {
    const matches = this.search(query);
    if (!query.trim() || matches.length !== 1) throw Error("Ask which thread");
    return matches[0];
  }
  private target(id: string) {
    const thread = this.threads().find((t) => t.id === id);
    if (!thread) throw Error("Thread unavailable");
    return thread;
  }
  async read(id: string) {
    this.target(id);
    const messages = await this.feed(id).history();
    return {
      thread: this.target(id),
      messages: messages.slice(-20).map((m, i, items) => {
        const text = m.text.replace(/^\[Voice request [a-f0-9-]{36}\] /, "");
        const limit = i >= items.length - 2 ? 4000 : 400;
        return {
          ...m,
          text: text.slice(0, limit),
          truncated: text.length > limit,
        };
      }),
    };
  }
  pending(id: string) {
    return Boolean(this.watches.get(id)?.size);
  }
  markHeard(id: string, messageId: number) {
    const heard = this.heard.get(id) ?? new Set<number>();
    heard.add(messageId);
    this.heard.set(id, heard);
  }
  async send(id: string, text: string, delivery: Delivery, callId: string) {
    const thread = this.target(id);
    if (
      !text.trim() ||
      !callId.trim() ||
      !["steer", "queue"].includes(delivery)
    )
      throw Error("Invalid delegation");
    const signature = JSON.stringify([id, text, delivery]);
    const prior = this.sends.get(callId);
    if (prior) {
      if (prior.signature !== signature) throw Error("Conflicting delegation");
      return prior.result;
    }
    const requestId = crypto.randomUUID();
    const marker = `[Voice request ${requestId}]`;
    const pending = this.watches.get(id) ?? new Set<string>();
    pending.add(marker);
    this.watches.set(id, pending);
    // Keep the watch even on uncertain delivery. Repeated tool events never send twice.
    const result = Promise.resolve().then(async () => {
      this.target(id);
      await this.feed(id).submit(`${marker} ${text}`, delivery, requestId);
      return thread;
    });
    this.sends.set(callId, { signature, result });
    return result;
  }
  // Called on idle/reconnect. Keep unacknowledged announcements available until playback confirms them.
  async replies(id: string) {
    this.target(id);
    const pending = this.watches.get(id);
    if (!pending?.size) return [];
    const history = await this.feed(id).history();
    const thread = this.target(id);
    const updates = [];
    let markers: string[] = [];
    for (const m of history) {
      if (m.role === "user") {
        const marker = m.text.split("] ", 1)[0] + "]";
        if (pending.has(marker)) markers.push(marker);
        else markers = [];
      } else if (markers.length) {
        if (this.heard.get(id)?.has(m.id))
          for (const key of markers) pending.delete(key);
        else
          updates.push({
            thread,
            messageId: m.id,
            text: m.text.slice(0, 1200),
          });
        markers = [];
      }
    }
    return updates;
  }
}
