import { batch, type Reply } from "./announcements.ts";
import { groups } from "./groups.ts";
import { readTools } from "./context.ts";
import type { Trace } from "./diagnostics.ts";
import { Dispatcher, type Thread, type Feed } from "./dispatcher.ts";
import type { ToolCall } from "./protocol.ts";
export type Channel = Feed & { stop(): Promise<void> };
export type Host = {
  threads(): Thread[];
  groupsReady?(): boolean;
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
    this.origin = origin ?? host.current();
    this.host = host;
    this.dispatcher = new Dispatcher(
      () => (this.closed ? [] : host.threads()),
      (id) => ({
        history: async (options) => (await this.channel(id)).history(options),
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
    const describe = (t: Thread) => ({
      ...t,
      status: t.status ?? "unknown",
      group: t.group ?? null,
      viewed: t.id === h.current(),
      defaultThread: t.id === this.origin,
      referenced: t.id === d.context.resolve("it", this.origin, h.current()),
    });
    if (call.name === "get_active_agents")
      return h
        .threads()
        .filter((t) => t.status === "busy")
        .map(describe);
    if (call.name === "search_threads") {
      const query = typeof a.query === "string" ? a.query.trim() : "";
      const group = typeof a.group === "string" ? a.group.trim().toLowerCase() : a.group;
      if (group !== undefined) {
        if (query) d.context.remember(undefined);
        if (!groups.includes(group)) return { error: `Use one of: ${groups.join(", ")}.` };
        if (h.groupsReady?.() === false)
          return { error: "Threads groups unavailable or still loading. Retry after loading; check that Threads is enabled." };
      }
      const offset = a.offset ?? 0;
      if (!Number.isSafeInteger(offset) || offset < 0) return { error: "Invalid search offset." };
      const found = d
        .search(query)
        .filter((t) => group === undefined || t.group === group)
        .sort(
          (a, b) => Number(b.id === this.origin) - Number(a.id === this.origin),
        );
      if (query)
        d.context.remember(found.length === 1 ? found[0].id : undefined);
      return found.slice(offset, offset + 30).map(describe);
    }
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
      if (!this.closed) d.context.remember(id);
      return { created: id, title: a.title };
    }
    const resume =
      call.name === "continue_reading" || call.name === "repeat_reading";
    const id = a.id;
    const target = resume
      ? d.context.continuation()
      : d.context.resolve(id, this.origin, h.current());
    if (resume && !target)
      return { error: "Nothing to continue or repeat. Ask what to read." };
    if (readTools.includes(call.name)) {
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
        const result = await d.read(thread.id, call.name, a.verbatim === true);
        this.target(thread.id);
        d.context.remember(thread.id);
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
    if (!target)
      return { error: "Unresolved session reference. Ask which thread." };
    const t = this.target(target);
    switch (call.name) {
      case "get_session_status":
        d.context.remember(t.id);
        return describe(t);
      case "open_thread":
        d.context.remember(t.id);
        h.open(t.id);
        return { requested: t.title };
      case "interrupt_thread": {
        if (!(await h.confirm("Stop work in " + t.title + "?")))
          return { cancelled: true };
        await (await this.channel(t.id)).stop();
        d.context.remember(t.id);
        h.log("Stop requested · " + t.title);
        return { requested: t.title };
      }
      case "send_request":
      case "send_message": {
        if (call.name === "send_request" && a.delivery === undefined)
          a.delivery = "steer";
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
        d.context.remember(t.id);
        this.watches.add(t.id);
        h.log(`Sent · ${t.title}`);
        return { sent: t.title, delivery: a.delivery };
      }
      default:
        throw Error("Unknown tool");
    }
  }
  async check(
    announce: (title: string, text: string) => boolean,
  ): Promise<boolean> {
    if (this.closed || this.checking) return false;
    this.checking = true;
    try {
      const updates: Reply[] = [];
      await Promise.all(
        [...this.watches].map(async (id) => {
          try {
            updates.push(...(await this.dispatcher.replies(id)));
            if (!this.dispatcher.pending(id)) this.watches.delete(id);
          } catch {
            this.host.trace?.("reply.check.failed");
          }
        }),
      );
      if (this.closed || !updates.length) return false;
      const valid = updates.filter((r) =>
        this.host.threads().some((t) => t.id === r.thread.id),
      );
      if (!valid.length) return false;
      const { items, title, text } = batch(valid);
      if (!announce(title, text)) return true;
      for (const r of items) {
        this.dispatcher.markHeard(r.thread.id, r.messageId);
        this.host.trace?.("reply.announced");
        this.host.log("Update · " + r.thread.title);
      }
      return valid.length > items.length;
    } finally {
      this.checking = false;
    }
  }
}
