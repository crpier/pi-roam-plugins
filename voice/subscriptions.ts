// Don't re-fetch history for every streaming token or document change.
export function onEntry(notify: () => void) {
  let last: number | undefined;
  return (raw: unknown) => {
    const entries = (raw as { entries?: { id: number }[] } | null)?.entries;
    const id = Array.isArray(entries) ? entries.at(-1)?.id : undefined;
    if (typeof id === "number" && last !== id) {
      last = id;
      notify();
    }
  };
}
