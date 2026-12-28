import { describe, type Excerpt } from "./handoff.ts";
import { batch } from "./announcements.ts";
import { tools } from "./openai.ts";
import { readTools } from "./context.ts";
import type { Trace } from "./diagnostics.ts";
import { Dispatcher, type Thread, type Feed } from "./dispatcher.ts";
import type { ToolCall } from "./protocol.ts";
export type Channel = Feed & { stop(): Promise<void> };
export type Host = {
  thread(): Thread | undefined;
  channel(): Promise<Channel>;
  confirm(prompt: string): Promise<boolean>;
  log(line: string): void;
  endCall?(): void;
  trace?: Trace;
  handoff?(): Excerpt | undefined;
  task?(session: string, request: string): void;
};
// One scope per call. Check it again after every deferred confirmation or feed acquisition.
export class Control {
  private host: Host;
  private dispatcher: Dispatcher;
  private closed = false;
  private checking = false;
  constructor(host: Host) {
    this.host = host;
    this.dispatcher = new Dispatcher(() => this.target(), {
      history: async (options) => (await this.channel()).history(options),
      submit: async (text, delivery, id, excerpt, current) => {
        const channel = await this.channel();
        if (current && !current()) throw Error("Stale turn");
        host.task?.(this.target().id, id);
        await channel.submit(text, delivery, id, excerpt);
      },
    });
  }
  close() {
    this.closed = true;
  }
  private target() {
    const thread = !this.closed && this.host.thread();
    if (!thread) throw Error("Thread unavailable");
    return thread;
  }
  private async channel() {
    this.target();
    const feed = await this.host.channel();
    this.target();
    return feed;
  }
  startup() {
    return this.dispatcher.startup();
  }
  async execute(call: ToolCall, current = () => true) {
    const t = this.target();
    const a = JSON.parse(call.arguments || "{}");
    // Reject obsolete targeting arguments rather than redirecting a write here.
    const spec = tools.find((t) => t.name === call.name);
    if (!spec) throw Error("Unknown tool");
    if (
      !a ||
      typeof a !== "object" ||
      Array.isArray(a) ||
      Object.keys(a).some((k) => !Object.hasOwn(spec.parameters.properties, k))
    )
      return {
        error: "Invalid arguments. Only the current conversation is available.",
      };
    const h = this.host,
      d = this.dispatcher;
    if (readTools.includes(call.name)) {
      h.trace?.("thread.lookup", { reason: "default", threads: 1, pinned: 1 });
      const thread = t;
      try {
        const result = await d.read(call.name, a.verbatim === true);
        this.target();
        h.log(`Read · ${thread.title} · ${result.messages.length} messages`);
        h.trace?.("read.result", {
          count: result.messages.length,
          reason: result.messages.length ? "ok" : "empty",
          truncated: result.messages.filter((m) => m.truncated).length,
          users: result.messages.filter((m) => m.role === "user").length,
          answers: result.messages.filter((m) => m.role === "assistant").length,
        });
        const last = result.messages.at(-1);
        if (last?.role === "assistant") d.markHeard(last.id);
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
    switch (call.name) {
      case "get_session_status":
        return { title: t.title, status: t.status ?? "unknown" };
      case "end_call":
        if (!call.call_id?.trim() || !current() || !h.endCall)
          return { cancelled: true };
        h.endCall();
        return { ended: true };
      case "interrupt_thread": {
        if (!(await h.confirm("Stop work in " + t.title + "?")))
          return { cancelled: true };
        const channel = await this.channel();
        this.target();
        if (!current()) return { cancelled: true };
        await channel.stop();
        h.log("Stop requested · " + t.title);
        return { requested: t.title };
      }
      case "ask_session_agent":
      case "send_request": {
        const lookup = call.name === "ask_session_agent";
        if (a.delivery === undefined) a.delivery = "steer";
        if (
          typeof a.text !== "string" ||
          !a.text.trim() ||
          !call.call_id?.trim() ||
          a.text.length > 6000 ||
          !["steer", "queue"].includes(a.delivery)
        )
          throw Error("Invalid request");
        const request = lookup
          ? `Question from this call. Answer without making changes. Use the relevant available sources directly, not just chat; for lists check all pages. Distinguish incomplete or unavailable results from empty ones. Start with a short spoken summary (include names for a list if possible), then give full details as useful.\n\n${a.text.trim()}`
          : a.text;
        const sent = await d.send(
          request,
          a.delivery,
          call.call_id,
          async () => {
            if (!current()) return;
            const excerpt = h.handoff?.();
            const detail = excerpt
              ? `\n\nVoice context (saved in chat)\n${describe(excerpt)}`
              : "";
            const approved = await h.confirm(
              `${a.delivery === "queue" ? "Queue for" : "Send to"} ${t.title}:\n${request}${detail}`,
            );
            if (approved) return { excerpt, current };
          },
        );
        if (!sent) return { cancelled: true };
        h.log(`Sent · ${t.title}`);
        if (lookup)
          return {
            pending: true,
            message:
              "Question sent. The answer will appear in this conversation. Do not claim results, poll chat or resend. Wait for the agent reply.",
          };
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
      const valid = await this.dispatcher.replies();
      if (this.closed || !this.host.thread() || !valid.length) return false;
      const { items, title, text } = batch(valid);
      if (!announce(title, text)) return true;
      for (const r of items) {
        this.dispatcher.markHeard(r.messageId);
        this.host.trace?.("reply.announced");
        this.host.log("Update · " + r.thread.title);
      }
      return valid.length > items.length;
    } catch {
      this.host.trace?.("reply.check.failed");
      return false;
    } finally {
      this.checking = false;
    }
  }
}
