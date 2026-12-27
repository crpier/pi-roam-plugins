import type { Message, Thread } from "./dispatcher.ts";

// Only retain positions, never copies of message bodies. Recheck access and fetch
// again even when repeating a passage. Entry numbers are stable within a feed.
type Cursor = { ids: number[]; index: number; offset: number };
export const readTools = [
  "get_last_message",
  "get_last_reply",
  "get_conversation",
  "get_recent_changes",
  "continue_reading",
  "repeat_reading",
];
export class SessionContext {
  private cursor?: Cursor;
  private seen?: number;
  // A separate snapshot, not a read-aloud operation. Never retain the text in the cursor.
  startup(thread: Thread, history: Message[]) {
    this.seen ??= history.at(-1)?.id ?? 0;
    const messages: {
      role: Message["role"];
      text: string;
      truncated: boolean;
    }[] = [];
    const snapshot = { title: thread.title.slice(0, 160), messages };
    for (const m of history.slice(-8).reverse()) {
      const { role, text, truncated } = excerpt(clean(m), 0, 1400);
      messages.unshift({ role, text, truncated });
      if (JSON.stringify(snapshot).length > 5000) {
        messages.shift();
        break;
      }
    }
    return JSON.stringify(snapshot);
  }
  position() {
    return this.cursor?.ids[this.cursor.index];
  }
  read(thread: Thread, history: Message[], tool: string, verbatim: boolean) {
    const all = history.map(clean);
    const previous = this.seen;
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
      if (changes || tool === "get_conversation")
        this.seen = all.at(-1)?.id ?? previous ?? 0;
      if (selected.length)
        this.cursor = {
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
    if (!c) return { thread, messages: [], ...meta, more: false };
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
function clean(m: Message) {
  return {
    ...m,
    text: m.text.replace(/^\[Voice request [a-f0-9-]{36}\] /, ""),
  };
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
