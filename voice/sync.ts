// Coalesce activity on one conversation. Only the newest completed snapshot
// can cross into this call; a superseded read never wins over a later one.
export function followChat(
  read: () => Promise<string>,
  deliver: (snapshot: string) => void,
  unavailable: () => void,
) {
  let revision = 0,
    busy = false,
    closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function notify() {
    if (closed) return;
    revision++;
    if (!busy && !timer) timer = setTimeout(run, 140);
  }
  async function run() {
    timer = undefined;
    if (closed) return;
    busy = true;
    const ticket = revision;
    try {
      const value = await read();
      if (!closed && ticket === revision) deliver(value);
    } catch {
      if (!closed) unavailable();
    } finally {
      busy = false;
      if (ticket !== revision) notify();
    }
  }
  return {
    notify,
    close() {
      closed = true;
      clearTimeout(timer);
    },
  };
}
