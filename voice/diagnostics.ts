// No free-form strings cross the diagnostics boundary. Filter both in the browser and on disk.
const names = [
  "call.start",
  "call.ready",
  "call.end",
  "call.failure",
  "call.mute",
  "mic.request",
  "mic.ready",
  "mic.denied",
  "speaker.track",
  "speaker.play",
  "speaker.failed",
  "rtc.wait",
  "rtc.resumed",
  "rtc.replace",
  "rtc.state",
  "rtc.failed",
  "rtc.ice",
  "rtc.offer",
  "rtc.answer",
  "provider.sent",
  "provider.send_failed",
  "confirmation.request",
  "confirmation.answer",
  "channel.open",
  "channel.close",
  "channel.error",
  "broker.request",
  "broker.answer",
  "broker.failed",
  "provider.error",
  "provider.invalid",
  "provider.ready",
  "delegation.start",
  "delegation.end",
  "response.created",
  "response.done",
  "response.completed",
  "response.failed",
  "response.incomplete",
  "response.cancelled",
  "route.missing",
  "route.duplicate",
  "tool.received",
  "tool.begin",
  "tool.result",
  "tool.failed",
  "tool.duplicate",
  "tool.output",
  "tool.resume",
  "thread.lookup",
  "feed.open",
  "feed.ready",
  "feed.timeout",
  "feed.failed",
  "feed.page",
  "read.result",
  "read.failed",
  "reply.check.failed",
  "reply.announced",
  "speech.user",
  "speech.assistant",
  "trace.dropped",
] as const;
const categories = [
  "live",
  "realtime",
  "connected",
  "checking",
  "automatic",
  "approved",
  "declined",
  "session.update",
  "session.instructions.append",
  "session.commentary.append",
  "response.item.create",
  "conversation.item.create",
  "response.create",
  "disconnected",
  "failed",
  "new",
  "connecting",
  "closed",
  "unknown",
  "ok",
  "empty",
  "cancelled",
  "incomplete",
  "completed",
  "denied",
  "missing",
  "timeout",
  "invalid",
  "rejected",
  "unavailable",
  "no_access",
  "network",
  "shutdown",
  "hangup",
  "error",
  "default",
  "explicit",
  "current",
  "other",
  "invalid_request_error",
  "server_error",
  "rate_limit_exceeded",
  "invalid_value",
  "unknown_parameter",
  "model_not_found",
  "insufficient_quota",
  "invalid_api_key",
  "NotAllowedError",
  "NotFoundError",
  "NotReadableError",
  "AbortError",
  "SecurityError",
  "TypeError",
  "OperationError",
  "InvalidStateError",
  "SyntaxError",
  "Error",
] as const;
const tools = [
  "search_threads",
  "read_thread",
  "get_last_message",
  "get_last_reply",
  "get_conversation",
  "get_active_agents",
  "get_session_status",
  "get_recent_changes",
  "continue_reading",
  "repeat_reading",
  "send_request",
  "send_message",
  "open_thread",
  "interrupt_thread",
  "create_thread",
] as const;
const metrics = [
  "count",
  "users",
  "answers",
  "ms",
  "status",
  "threads",
  "pinned",
  "autoSend",
  "announcements",
  "bytes",
  "group",
  "delegation",
  "hasId",
  "hasParent",
  "pages",
  "more",
  "truncated",
  "retry",
  "muted",
  "chars",
  "canRead",
  "canSend",
  "canStop",
  "seq",
  "elapsed",
] as const;
export type Name = (typeof names)[number];
export type Fields = Partial<Record<(typeof metrics)[number], number>> & {
  reason?: string;
  tool?: string;
};
export type Trace = (event: Name, fields?: Fields) => void;
export type Row = Fields & { event: Name; seq: number; elapsed: number };
export function clean(raw: unknown): Row | undefined {
  if (!raw || typeof raw !== "object") return;
  const r = raw as Row;
  if (
    !names.includes(r.event) ||
    !Number.isSafeInteger(r.seq) ||
    !Number.isSafeInteger(r.elapsed)
  )
    return;
  const row: Row = { event: r.event, seq: r.seq, elapsed: r.elapsed };
  for (const field of metrics) {
    const val = r[field];
    if (typeof val === "number" && Number.isSafeInteger(val) && val >= 0)
      row[field] = val;
  }
  if (r.reason !== undefined)
    row.reason = categories.some((x) => x === r.reason) ? r.reason : "unknown";
  if (r.tool !== undefined)
    row.tool = tools.some((x) => x === r.tool) ? r.tool : "unknown";
  return row;
}
export function diagnosticSession(
  write: (id: string, rows: Row[]) => Promise<boolean>,
  warn: () => void,
) {
  const id = crypto.randomUUID(),
    start = performance.now();
  let seq = 0,
    ended = false,
    busy = false,
    dropped = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const buffer: Row[] = [];
  const flush = async () => {
    if (busy) return;
    busy = true;
    try {
      while (buffer.length) {
        const rows = buffer.splice(0, 32);
        if (!(await write(id, rows))) warn();
      }
    } catch {
      warn();
    } finally {
      busy = false;
    }
  };
  const trace: Trace = (event, fields = {}) => {
    if (ended) return;
    if (
      buffer.length >= 128 &&
      event !== "call.end" &&
      event !== "trace.dropped"
    ) {
      dropped++;
      return;
    }
    const row = clean({
      ...fields,
      event,
      seq: ++seq,
      elapsed: Math.round(performance.now() - start),
    });
    if (!row) return;
    buffer.push(row);
    if (!timer)
      timer = setTimeout(() => {
        timer = undefined;
        void flush();
      }, 250);
  };
  function end(reason: string) {
    if (ended) return;
    if (dropped) trace("trace.dropped", { count: dropped });
    trace("call.end", { reason });
    ended = true;
    clearTimeout(timer);
    void flush();
  }
  return { id, trace, end, flush };
}
