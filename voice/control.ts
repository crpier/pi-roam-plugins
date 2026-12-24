import type { Trace } from "./diagnostics.ts";
import { Dispatcher, type Thread, type Feed } from "./dispatcher.ts";
import type { ToolCall } from "./protocol.ts";
export type Channel = Feed & { stop(): Promise<void> };
export type Host = {
  threads(): Thread[];
  current(): string | undefined;
  channel(id: string): Promise<Channel>;
  open(id: string): void;
  create(title: string): Promise<string>;
  confirm(prompt: string): Promise<boolean>;
  log(line: string): void;
  trace?: Trace;
  task?(session: string, request: string): void;
};
// One scope per call. Check it again after every deferred confirmation or feed acquisition.
export class Control {
  private host: Host;
  private dispatcher: Dispatcher;
  private closed = false;
  private watches = new Set<string>();
  private checking = false;
  private origin?: string;
  constructor(host: Host, origin?: string) {
    this.origin = origin;
    this.host = host;
    this.dispatcher = new Dispatcher(
      () => (this.closed ? [] : host.threads()),
      (id) => ({
        history: async () => (await this.channel(id)).history(),
        submit: async (...a) => {
          const channel = await this.channel(id);
          host.task?.(id, a[2]);
          await channel.submit(...a);
        },
      }),
    );
  }
  close() {
    this.closed = true;
    this.watches.clear();
  }
  private target(id: unknown) {
    const t = this.host.threads().find((t) => t.id === id);
    if (!t || this.closed) throw Error("Not enabled");
    return t;
  }
  private async channel(id: string) {
    this.target(id);
    const feed = await this.host.channel(id);
    this.target(id);
    return feed;
  }
  async execute(call: ToolCall) {
    if (this.closed) throw Error("Call ended");
    const a = JSON.parse(call.arguments || "{}");
    const h = this.host,
      d = this.dispatcher;
    if (call.name === "search_threads")
      return d
        .search(typeof a.query === "string" ? a.query : "")
        .sort(
          (a, b) => Number(b.id === this.origin) - Number(a.id === this.origin),
        )
        .slice(0, 30)
        .map((t) => ({
          ...t,
          viewed: t.id === h.current(),
          defaultThread: t.id === (this.origin ?? h.current()),
        }));
    if (call.name === "create_thread") {
      if (
        typeof a.title !== "string" ||
        !a.title.trim() ||
        a.title.length > 120 ||
        !(await h.confirm("Create in Global: " + a.title)) ||
        this.closed
      )
        return { cancelled: true };
      const id = await h.create(a.title);
      return { created: id, title: a.title };
    }
    if (call.name === "read_thread") {
      const id = typeof a.id === "string" ? a.id.trim() : a.id;
      const target =
        !id || id === "current" || id === "default"
          ? (this.origin ?? h.current())
          : id;
      h.trace?.("thread.lookup", {
        reason:
          !id || id === "default" || id === "current" ? "default" : "explicit",
        threads: h.threads().length,
        pinned: Number(!!target && target === this.origin),
      });
      if (!h.threads().some((t) => t.id === target)) {
        h.trace?.("read.failed", { reason: "missing" });
        h.log("Read failed · thread not found");
        return {
          error:
            "Thread not found. Use search_threads for the exact id, or omit id for the starting session.",
        };
      }
      const thread = this.target(target);
      try {
        const result = await d.read(thread.id);
        this.target(thread.id);
        h.log(`Read · ${thread.title} · ${result.messages.length} messages`);
        h.trace?.("read.result", {
          count: result.messages.length,
          reason: result.messages.length ? "ok" : "empty",
          truncated: result.messages.filter((m) => m.truncated).length,
          users: result.messages.filter((m) => m.role === "user").length,
          answers: result.messages.filter((m) => m.role === "assistant").length,
        });
        const last = result.messages.at(-1);
        if (last?.role === "assistant") d.markHeard(thread.id, last.id);
        return result;
      } catch (error) {
        const reason =
          error instanceof Error &&
          [
            "Feed unavailable",
            "Read access required",
            "Thread unavailable",
          ].includes(error.message)
            ? error.message
            : "Could not retrieve messages";
        h.trace?.("read.failed", {
          reason:
            reason === "Feed unavailable"
              ? "timeout"
              : reason === "Read access required"
                ? "no_access"
                : reason === "Thread unavailable"
                  ? "unavailable"
                  : "error",
        });
        if (!this.closed) h.log(`Read failed · ${thread.title} · ${reason}`);
        return { error: reason };
      }
    }
    const t = this.target(a.id ?? this.origin ?? h.current());
    switch (call.name) {
      case "open_thread":
        h.open(t.id);
        return { requested: t.title };
      case "interrupt_thread": {
        if (!(await h.confirm("Stop work in " + t.title + "?")))
          return { cancelled: true };
        await (await this.channel(t.id)).stop();
        h.log("Stop requested · " + t.title);
        return { requested: t.title };
      }
      case "send_message": {
        if (
          typeof a.text !== "string" ||
          a.text.length > 6000 ||
          !["steer", "queue"].includes(a.delivery)
        )
          throw Error("Invalid request");
        if (
          !(await h.confirm(
            `${a.delivery === "queue" ? "Queue for" : "Send to"} ${t.title}:\n${a.text}`,
          ))
        )
          return { cancelled: true };
        this.target(t.id);
        await d.send(t.id, a.text, a.delivery, call.call_id);
        this.watches.add(t.id);
        h.log(`Sent · ${t.title}`);
        return { sent: t.title, delivery: a.delivery };
      }
      default:
        throw Error("Unknown tool");
    }
  }
  async check(announce: (title: string, text: string) => boolean) {
    if (this.closed || this.checking) return;
    this.checking = true;
    try {
      await Promise.all(
        [...this.watches].map(async (id) => {
          try {
            const updates = await this.dispatcher.replies(id);
            for (const r of updates) {
              if (this.closed) return;
              if (announce(r.thread.title, r.text)) {
                this.dispatcher.markHeard(id, r.messageId);
                this.host.trace?.("reply.announced");
                this.host.log("Update · " + r.thread.title);
              }
            }
            if (!this.dispatcher.pending(id)) this.watches.delete(id);
          } catch {
            this.host.trace?.(
              "reply.check.failed",
            ); /* Retry transient feed failures at the next check. */
          }
        }),
      );
    } finally {
      this.checking = false;
    }
  }
}
