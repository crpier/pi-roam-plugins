import { port, slots } from "./options.ts";
import { googleProvider, type Row, type Call } from "./google.ts";
import { requireThat as check } from "./http.ts";

const reads = [
    "list_calendars",
    "list_events",
    "get_event",
    "search_events",
    "suggest_time",
  ],
  writes = ["create_event", "update_event"];
const { configure, run, testConnection } = googleProvider({
  service: "calendar",
  version: "0.4.2",
  port,
  slots,
  tools: {
    read: { read: reads, write: [] },
    edit: { read: ["get_event"], write: writes },
  },
});
export { configure, testConnection };
export const slotFor = (r: Row) =>
  ["create", "edit", "editStatus"].includes(r.op) ? "edit" : "read";
// Node 26 built-in Temporal. Reject both skipped and repeated wall times on writes.
declare const Temporal: {
  PlainDateTime: {
    from(s: string): {
      toZonedDateTime(
        z: string,
        options: { disambiguation: "reject" },
      ): { epochNanoseconds: bigint };
    };
  };
  Instant: { from(s: string): { epochNanoseconds: bigint } };
};
function wall(v: string, zone: string) {
  return Temporal.PlainDateTime.from(v).toZonedDateTime(zone, {
    disambiguation: "reject",
  }).epochNanoseconds;
}
const limits: Record<string, number> = {
  summary: 250,
  location: 500,
  description: 2000,
  updated: 64,
  calendar: 320,
  id: 1024,
  q: 250,
  cursor: 3000,
  zone: 80,
};
function plan(r: Row): [string, Row] {
  const {
    op = "status",
    calendar,
    cursor,
    q,
    start,
    end,
    zone,
    id,
    minutes,
  } = r;
  const fields = (...names: string[]) =>
    check(Object.keys(r).every((k) => k === "op" || names.includes(k)));
  for (const [k, v] of Object.entries(r)) {
    if (k === "minutes") check(Number.isInteger(v) && v >= 1 && v <= 1440);
    else if (k === "allDay") check(typeof v === "boolean");
    else
      check(
        typeof v === "string" &&
          v.trim() &&
          !/[\p{C}\p{Zl}\p{Zp}]/u.test(v) &&
          v.length <= (limits[k] ?? 19),
      );
  }
  const time: Row = {};
  if (zone) {
    check(/^[A-Za-z0-9_][A-Za-z0-9_+/-]*$/.test(zone));
    try {
      new Intl.DateTimeFormat("en", { timeZone: zone });
    } catch {
      check(false, "invalid_zone");
    }
    time.timeZone = zone;
  }
  if (start || end) {
    check(start && end && start < end);
    for (const v of [start, end]) {
      check(
        /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(v) &&
          !v.startsWith("0000") &&
          Number.isFinite(Date.parse(v + "Z")) &&
          new Date(v + "Z").toISOString() === v + ".000Z",
      );
      if (r.allDay) check(v.endsWith("T00:00:00"));
      else if (zone && slotFor(r) === "edit") {
        try {
          wall(v, zone);
        } catch {
          check(false, "ambiguous_or_missing_time");
        }
      }
    }
    time.startTime = start;
    time.endTime = end;
  }
  const page = { pageSize: 8, pageToken: cursor };
  switch (op) {
    case "status":
    case "editStatus":
      fields();
      return ["status", {}];
    case "calendars":
      fields("cursor");
      return ["list_calendars", page];
    case "search":
      fields("q", "cursor");
      check(q);
      return ["search_events", { ...page, query: q }];
    case "event":
      fields("id", "calendar");
      check(id);
      return ["get_event", { eventId: id, calendarId: calendar }];
    case "events":
      fields("calendar", "cursor", "q", "start", "end", "zone");
      check(!q || start);
      return [
        "list_events",
        {
          ...page,
          ...time,
          calendarId: calendar,
          fullText: q,
          orderBy: "startTime",
        },
      ];
    case "slots":
      fields("calendar", "start", "end", "zone", "minutes");
      check(start && minutes && /^[^@\s,;]+@[^@\s,;]+$/.test(calendar));
      return [
        "suggest_time",
        { ...time, durationMinutes: minutes, attendeeEmails: [calendar] },
      ];
    case "create":
    case "edit": {
      const create = op === "create";
      fields(
        "summary",
        "description",
        "location",
        "start",
        "end",
        "allDay",
        "zone",
        ...(create ? [] : ["id", "updated"]),
      );
      check(create ? r.summary && start : id && r.updated);
      check(r.summary || r.description || r.location || start);
      check(start || (!zone && !("allDay" in r)));
      const args: Row = { ...time, notificationLevel: "NONE" };
      for (const k of ["summary", "description", "location", "allDay"])
        if (k in r) args[k] = r[k];
      return create
        ? [
            "create_event",
            { ...args, visibility: "private", addGoogleMeetUrl: false },
          ]
        : ["update_event", { ...args, eventId: id }];
    }
    default:
      check(false);
  }
}
function pick(r: Row, keys: string): Row {
  const out: Row = {};
  for (const k of keys.split(" ")) if (typeof r[k] === "string") out[k] = r[k];
  return out;
}
function event(r: Row, detail = false) {
  const out = pick(
    r,
    "id status summary recurringEventId transparency eventType updated",
  );
  check(out.id, "invalid_response");
  for (const k of ["start", "end", "originalStartTime"])
    if (r[k]) out[k] = pick(r[k], "date dateTime timeZone");
  if (!detail && out.summary?.length > 350) {
    out.summary = out.summary.slice(0, 350);
    out.truncated = true;
  }
  if (detail)
    for (const k of ["description", "location"])
      if (typeof r[k] === "string") {
        out[k] = r[k].slice(0, 4000);
        out[k + "Truncated"] = r[k].length > 4000;
      }
  if (
    /^https:\/\/(calendar\.google\.com\/|www\.google\.com\/calendar\/)/.test(
      r.htmlLink,
    )
  )
    out.url = r.htmlLink;
  for (const a of r.attendees ?? [])
    if (a.self === true) out.response = a.responseStatus;
  return out;
}
function personal(r: Row) {
  return (
    r.organizer?.self === true &&
    !r.attendeesOmitted &&
    (r.attendees ?? []).every(
      (a: Row) => a.self === true && !a.additionalGuests,
    ) &&
    !r.recurringEventId &&
    !r.originalStartTime &&
    (!("recurrence" in r) ||
      (Array.isArray(r.recurrence) && !r.recurrence.length)) &&
    ["DEFAULT", "default"].includes(r.eventType ?? "DEFAULT") &&
    r.status === "confirmed"
  );
}
async function change(call: Call, name: string, args: Row, r: Row) {
  if (name === "update_event") {
    const old = await call("get_event", { eventId: r.id });
    if (old.id !== r.id || old.updated !== r.updated)
      return { status: "stale" };
    if (!personal(old)) return { status: "not_personal" };
    if (r.start && "date" in old.start !== (r.allDay ?? false))
      return { status: "wrong_day_type" };
  }
  const { id } = await call(name, args);
  check(typeof id === "string" && id && (!r.id || id === r.id));
  const row = await call("get_event", { eventId: id });
  check(row.id === id && personal(row));
  for (const k of ["summary", "description", "location", "visibility"])
    if (k in args) check(row[k] === args[k]);
  for (const k of ["start", "end"])
    if (k in r) {
      if (r.allDay) check(row[k].date === r[k].slice(0, 10));
      else if (r.zone)
        check(
          Temporal.Instant.from(row[k].dateTime).epochNanoseconds ===
            wall(r[k], r.zone),
        );
      else
        check(
          row[k].dateTime?.slice(0, 19) === r[k] &&
            /^(?:\.0+)?(?:Z|[+-]\d\d:\d\d)?$/.test(row[k].dateTime.slice(19)),
        );
    }
  return { status: "verified", event: event(row) };
}
async function handle(call: Call, r: Row, name: string, args: Row) {
  if (writes.includes(name)) return change(call, name, args, r);
  if (r.calendar) {
    let found = false,
      pageToken;
    for (let i = 0; i < 5; i++) {
      const p = await call("list_calendars", { pageSize: 50, pageToken });
      if (p.calendars?.some((c: Row) => c.id === r.calendar)) {
        found = true;
        break;
      }
      pageToken = p.nextPageToken;
      if (!pageToken) break;
    }
    check(found, "calendar_not_listed");
  }
  const d = await call(name, args);
  if (name === "status") return d;
  if (name === "get_event") {
    check(d.id === r.id, "unexpected_id");
    return { status: "ready", event: event(d, true) };
  }
  if (name === "suggest_time") {
    if (
      Array.isArray(d.omittedAttendees)
        ? d.omittedAttendees.length
        : d.omittedAttendees
    )
      return { status: "availability_unknown" };
    return {
      status: "ready",
      suggestions: (d.timeSlots ?? []).map((x: Row) => {
        const slot = pick(x, "startTime endTime");
        for (const k of ["start", "end"]) {
          if (k in x) slot[k] = pick(x[k], "date dateTime timeZone");
          check(slot[k + "Time"] || slot[k]?.dateTime, "invalid_response");
        }
        return slot;
      }),
    };
  }
  const cursor = d.nextPageToken ?? null;
  check(
    !cursor || (cursor !== r.cursor && cursor.length <= 3000),
    "pagination_error",
  );
  return name === "list_calendars"
    ? {
        status: "ready",
        cursor,
        calendars: (d.calendars ?? []).map((c: Row) =>
          pick(c, "id summary timeZone"),
        ),
      }
    : {
        status: "ready",
        cursor,
        events: (d.events ?? []).map((e: Row) => event(e)),
        timeZone: d.timeZone,
      };
}
export async function execute(
  r: Row,
  secret: string,
  signal: AbortSignal,
  permitted: () => Promise<boolean>,
) {
  const slot = slotFor(r);
  let choice: [string, Row];
  try {
    choice = plan(r);
  } catch {
    return JSON.stringify({ status: "invalid_request" });
  }
  return run(slot, secret, signal, permitted, (call) =>
    handle(call, r, ...choice),
  );
}
