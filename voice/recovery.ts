// A transient WebRTC disconnect does not end a call. Give ICE a chance to
// recover before spending the call's one replacement-session allowance.
export function recovery(hooks: {
  waiting(): void;
  resumed(): void;
  replace(): void;
  exhausted(): void;
}) {
  let stopped = false,
    waiting = false,
    replaced = false;
  let grace: ReturnType<typeof setTimeout> | undefined;
  function lost() {
    if (stopped) return;
    clearTimeout(grace);
    if (replaced) {
      stop();
      hooks.exhausted();
      return;
    }
    replaced = true;
    if (!waiting) hooks.waiting();
    waiting = false;
    hooks.replace();
  }
  function stop() {
    stopped = true;
    clearTimeout(grace);
  }
  return {
    stop,
    lost,
    state(state: RTCPeerConnectionState) {
      if (stopped) return;
      if (state === "failed") return lost();
      if (state === "disconnected" && !waiting) {
        waiting = true;
        hooks.waiting();
        grace = setTimeout(lost, 5000);
      }
      if (state === "connected" && waiting) {
        clearTimeout(grace);
        waiting = false;
        hooks.resumed();
      }
    },
  };
}
