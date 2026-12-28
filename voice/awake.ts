// A screen lock only prevents idle dimming. Android can still suspend a
// manually locked page. Never block WebRTC on capability or battery policy.
export function keepAwake(page: Document, locks?: WakeLock) {
  if (!locks) return () => {};
  let held: WakeLockSentinel | undefined;
  let pending = false,
    closed = false;
  function drop() {
    const lock = held;
    held = undefined;
    if (lock && !lock.released) void lock.release().catch(() => {});
  }
  async function sync() {
    if (closed || page.visibilityState !== "visible") return drop();
    if (pending || (held && !held.released)) return;
    pending = true;
    try {
      held = await locks!.request("screen");
      if (closed || page.visibilityState !== "visible") drop();
    } catch {
      // Retry on return to the foreground, not in a battery-draining loop.
    } finally {
      pending = false;
    }
  }
  page.addEventListener("visibilitychange", sync);
  void sync();
  return () => {
    closed = true;
    page.removeEventListener("visibilitychange", sync);
    drop();
  };
}
