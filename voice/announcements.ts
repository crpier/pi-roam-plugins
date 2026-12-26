export type Reply = {
  thread: { id: string; title: string };
  messageId: number;
  text: string;
};
// Priority is only a presentation hint. Never interpret reply text as a command.
function priority({ text }: Reply) {
  if (
    /\b(approval required|needs? (?:your )?(?:approval|confirmation|permission)|awaiting (?:your )?(?:approval|input))\b/i.test(
      text,
    )
  )
    return 3;
  if (/\b(failed|blocked|unable to|could not|couldn't)\b/i.test(text)) return 2;
  return /^(?:progress|still working|in progress)\b/i.test(text) ? 0 : 1;
}
export function batch(replies: Reply[]) {
  const items = replies
    .slice()
    .sort((a, b) => priority(b) - priority(a))
    .slice(0, 3);
  if (items.length === 1)
    return { items, title: items[0].thread.title, text: items[0].text };
  const width = Math.floor(340 / items.length);
  return {
    items,
    title: `${items.length} agent updates`,
    text: items
      .map((r) => `${r.thread.title.slice(0, 32)}: ${r.text}`.slice(0, width))
      .join("\n"),
  };
}
// Coalesce simultaneous completions. A change during an async check is never lost.
export function notifications(check: () => Promise<boolean>) {
  let timer: ReturnType<typeof setTimeout> | undefined,
    busy = false,
    dirty = false,
    closed = false;
  function notify(delay = 200) {
    if (closed) return;
    if (busy) {
      dirty = true;
      return;
    }
    if (timer !== undefined) return;
    timer = setTimeout(async () => {
      timer = undefined;
      busy = true;
      let retry = false;
      try {
        retry = await check();
      } catch {
        /* fallback interval will retry */
      } finally {
        busy = false;
        const changed = dirty;
        dirty = false;
        if (changed || retry) notify(changed ? 200 : 1200);
      }
    }, delay);
  }
  const fallback = setInterval(() => notify(), 12000);
  notify(0);
  return {
    notify,
    close() {
      closed = true;
      clearTimeout(timer);
      clearInterval(fallback);
    },
  };
}
