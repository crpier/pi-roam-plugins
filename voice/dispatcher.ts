import type { Excerpt } from "./handoff.ts";
import { SessionContext } from "./context.ts";
export type Thread = { id: string; title: string; status?: string };
export type HistoryOptions = {
  untilId?: number;
  needReply?: boolean;
  recent?: number;
};
export type Delivery = "steer" | "queue";
export type Message = { id: number; role: "user" | "assistant"; text: string };
export type Feed = {
  history(options?: HistoryOptions): Promise<Message[]>; // chronological, final answers only for assistant
  submit(
    text: string,
    delivery: Delivery,
    requestId: string,
    excerpt?: Excerpt,
    current?: () => boolean,
  ): Promise<void>;
};
// A call receives exactly one conversation capability. No target lookup by name or ID.
export class Dispatcher {
  private thread: () => Thread;
  private feed: Feed;
  private sends = new Map<
    string,
    { signature: string; result: Promise<Thread | undefined> }
  >();
  private watches = new Set<string>();
  private heard = new Set<number>();
  constructor(thread: () => Thread, feed: Feed) {
    this.thread = thread;
    this.feed = feed;
  }
  private readonly context = new SessionContext();
  async startup() {
    const history = await this.feed.history({ recent: 8 });
    return this.context.startup(this.thread(), history);
  }
  async read(tool = "get_conversation", verbatim = false) {
    const history = await this.feed.history({
      needReply: tool === "get_last_reply",
      untilId:
        tool === "continue_reading" || tool === "repeat_reading"
          ? this.context.position()
          : undefined,
    });
    return this.context.read(this.thread(), history, tool, verbatim);
  }
  markHeard(messageId: number) {
    this.heard.add(messageId);
  }
  async send(
    text: string,
    delivery: Delivery,
    callId: string,
    review?: () => Promise<
      { excerpt: Excerpt | undefined; current: () => boolean } | undefined
    >,
  ) {
    const thread = this.thread();
    if (
      !text.trim() ||
      !callId.trim() ||
      !["steer", "queue"].includes(delivery)
    )
      throw Error("Invalid delegation");
    const signature = JSON.stringify([text, delivery]);
    const prior = this.sends.get(callId);
    if (prior) {
      if (prior.signature !== signature) throw Error("Conflicting delegation");
      return prior.result;
    }
    const requestId = crypto.randomUUID();
    const marker = `[Voice request ${requestId}]`;
    // Keep the watch even on uncertain delivery. Repeated tool events never send twice.
    const result = Promise.resolve().then(async () => {
      this.thread();
      // Claim the tool ID before consuming captions or asking for confirmation.
      const approved = await review?.();
      if (review && !approved?.current()) return;
      this.thread();
      this.watches.add(marker);
      await this.feed.submit(
        `${marker} ${text}`,
        delivery,
        requestId,
        approved?.excerpt,
        approved?.current,
      );
      return thread;
    });
    this.sends.set(callId, { signature, result });
    return result;
  }
  // Called on idle/reconnect. Keep unacknowledged announcements available until playback confirms them.
  async replies() {
    this.thread();
    const pending = this.watches;
    if (!pending.size) return [];
    const history = await this.feed.history();
    const thread = this.thread();
    const updates = [];
    let markers: string[] = [];
    for (const m of history) {
      if (m.role === "user") {
        const marker = m.text.split("] ", 1)[0] + "]";
        if (pending.has(marker)) markers.push(marker);
        else markers = [];
      } else if (markers.length) {
        if (this.heard.has(m.id))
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
