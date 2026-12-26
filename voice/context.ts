import type { Message, Thread } from "./dispatcher.ts";

// Only retain positions, never copies of message bodies. Recheck access and fetch
// again even when repeating a passage. Entry numbers are stable within a feed.
type Cursor = { thread: string; ids: number[]; index: number; offset: number };
export const readTools = [
  "read_thread",
  "get_last_message",
  "get_last_reply",
  "get_conversation",
  "get_recent_changes",
  "continue_reading",
  "repeat_reading",
];
export class SessionContext {
  private last?: string;
  private cursor?: Cursor;
  private seen = new Map<string, number>();
  remember(id?: string) {
    this.last = id;
  }
  resolve(id: unknown, origin: string | undefined, viewed: string | undefined) {
    if (id === undefined) return origin;
    if (typeof id !== "string") return;
    const ref = id.trim();
    switch (ref) {
      case "current":
      case "default":
      case "here":
      case "starting":
        return origin;
      case "viewed":
      case "visible":
        return viewed;
      case "it":
      case "last":
      case "that":
        return this.last;
      default:
        return ref || undefined;
    }
  }
  continuation() {
    return this.cursor?.thread;
  }
  position() {
    return this.cursor?.ids[this.cursor.index];
  }
  read(thread: Thread, history: Message[], tool: string, verbatim: boolean) {
    const all = history.map((m) => ({
      ...m,
      text: m.text.replace(/^\[Voice request [a-f0-9-]{36}\] /, ""),
    }));
    const previous = this.seen.get(thread.id);
    const resume = tool === "continue_reading" || tool === "repeat_reading";
    const changes = tool === "get_recent_changes";
    const eligible =
      tool === "get_last_reply"
        ? all.filter((m) => m.role === "assistant")
        : changes && previous !== undefined
          ? all.filter((m) => m.id > previous)
          : all;
    const selected = eligible.slice(
      tool === "get_last_reply" || tool === "get_last_message" ? -1 : -20,
    );
    const meta = changes
      ? {
          firstCheck: previous === undefined,
          partial:
            eligible.length > 20 ||
            (!!previous && all.length > 0 && all[0].id > previous),
        }
      : {};
    if (!resume) {
      this.cursor = undefined;
      if (changes || tool === "get_conversation" || tool === "read_thread")
        this.seen.set(thread.id, all.at(-1)?.id ?? previous ?? 0);
      if (selected.length)
        this.cursor = {
          thread: thread.id,
          ids: selected.map((m) => m.id),
          index: verbatim ? 0 : selected.length - 1,
          offset: 0,
        };
      if (!verbatim && selected.length > 1) {
        const messages = selected.map((m, i) =>
          excerpt(m, 0, i >= selected.length - 2 ? 4000 : 400),
        );
        return { thread, messages, ...meta, more: messages.at(-1)!.truncated };
      }
    }
    const c = this.cursor;
    if (!c || c.thread !== thread.id)
      return { thread, messages: [], ...meta, more: false };
    let index = c.index,
      offset = c.offset;
    let item = all.find((m) => m.id === c.ids[index]);
    if (item && tool === "continue_reading") {
      offset += excerpt(item, offset, 4000).text.length;
      if (offset >= item.text.length) {
        if (++index >= c.ids.length)
          return { thread, messages: [], more: false, end: true };
        item = all.find((m) => m.id === c.ids[index]);
        offset = 0;
      }
    }
    if (!item)
      return {
        thread,
        messages: [],
        more: false,
        error: "Reading position unavailable. Ask to start again.",
      };
    const part = excerpt(item, offset, 4000);
    this.cursor = { ...c, index, offset };
    return {
      thread,
      messages: [part],
      ...meta,
      more: part.truncated || index + 1 < c.ids.length,
    };
  }
}
function excerpt(message: Message, start: number, limit: number) {
  let end = start + limit;
  if (/[\uD800-\uDBFF]/.test(message.text.charAt(end - 1))) end--;
  return {
    ...message,
    text: message.text.slice(start, end),
    truncated: message.text.length > end,
  };
}
