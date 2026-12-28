import { port, slots } from "./options.ts";
import { googleProvider, type Row, type Call } from "./google.ts";
import { requireThat as check } from "./http.ts";

export const slotFor = (r: Row) =>
  ["create", "rename", "labelStatus"].includes(r.op) ? "labels" : "mail";
const { configure, run, testConnection } = googleProvider({
  service: "gmail",
  version: "0.7.0",
  port,
  slots,
  tools: {
    mail: {
      read: ["search_threads", "get_message", "get_thread", "list_labels"],
      write: ["create_draft", "update_message_labels"],
    },
    labels: { read: ["list_labels"], write: ["create_label", "update_label"] },
  },
});
export { configure, testConnection };
function summary(m: Row) {
  const data: Row = {};
  for (const k of ["id", "threadId", "subject", "sender", "snippet", "date"])
    if (typeof m[k] === "string") data[k] = m[k].slice(0, 300);
  data.to = (m.toRecipients ?? [])
    .slice(0, 3)
    .map((x: string) => x.slice(0, 140));
  data.labels = (m.labelIds ?? []).slice(0, 16);
  if (
    m.viewUrl?.startsWith("https://mail.google.com/") &&
    m.viewUrl.length < 400
  )
    data.url = m.viewUrl;
  return data;
}
async function handle(r: Row, call: Call) {
  const { op = "status", id, label, offset = 0 } = r;
  const fields = (...names: string[]) =>
    check(Object.keys(r).every((k) => k === "op" || names.includes(k)));
  check(
    Number.isSafeInteger(offset) &&
      offset >= 0 &&
      offset <= 100000000 &&
      Object.entries(r).every(
        ([k, v]) => k === "offset" || typeof v === "string",
      ),
  );
  if (op === "status" || op === "labelStatus") {
    fields();
    return await call("status", {});
  }
  if (op === "create" || op === "rename") {
    const rename = op === "rename";
    fields("name", ...(rename ? ["label"] : []));
    check(
      r.name &&
        r.name.length <= 100 &&
        r.name.trim() === r.name &&
        !/[\p{C}\p{Zl}\p{Zp}]/u.test(r.name),
    );
    if (rename) check(/^Label_\d+$/.test(r.label));
    const d = rename
      ? await call("update_label", { labelId: r.label, displayName: r.name })
      : await call("create_label", {
          displayName: r.name,
          autoCreateParentLabels: false,
        });
    check(/^Label_\d+$/.test(d.labelId) && (!rename || d.labelId === r.label));
    const rows = (await call("list_labels", {})).labels ?? [];
    check(rows.some((x: Row) => x.labelId === d.labelId && x.name === r.name));
    return { status: "updated", label: d.labelId };
  }
  if (op === "search" || op === "ids") {
    fields("q", "cursor");
    check((r.q ?? "").length <= 250 && (r.cursor ?? "").length <= 3000);
    const ids = op === "ids";
    const d = await call("search_threads", {
      query: r.q ?? "",
      pageSize: ids ? 50 : 8,
      view: ids ? "THREAD_VIEW_IDS_ONLY" : "THREAD_VIEW_SUMMARY",
      pageToken: r.cursor || undefined,
    });
    const threads: Row[] = d.threads ?? [];
    const common = {
      status: "ready",
      cursor: d.nextPageToken ?? null,
      omissionsReported: !!d.omittedContent,
    };
    return ids
      ? {
          ...common,
          ids: threads.map((t) => t.id),
          estimate: d.resultCountEstimate,
        }
      : {
          ...common,
          threads: threads.map((t) => ({
            ...summary(t),
            count: t.messageCount,
            latest: t.messages?.length ? summary(t.messages.at(-1)) : null,
          })),
        };
  }
  if (op === "draft") {
    fields("to", "body", "subject");
    check(
      r.to?.length <= 320 &&
        /^[\w.+%-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(r.to) &&
        r.body?.length > 0 &&
        r.body.length <= 8000 &&
        r.subject?.length > 0 &&
        r.subject.length <= 250 &&
        !/[\r\n]/.test(r.subject),
    );
    const d = await call("create_draft", {
      to: [r.to],
      subject: r.subject,
      body: r.body,
    });
    check(typeof d.id === "string" && d.id);
    return { status: "draft_created", id: d.id };
  }
  if (op === "labels") {
    fields("offset");
    const rows = (await call("list_labels", {})).labels ?? [];
    const end = offset + 40;
    return {
      status: "ready",
      items: rows.slice(offset, end).map((x: Row) => ({
        id: x.labelId,
        name: x.name.slice(0, 200),
        messagesTotal: x.messagesTotal,
        messagesUnread: x.messagesUnread,
        threadsTotal: x.threadsTotal,
        threadsUnread: x.threadsUnread,
      })),
      next: end < rows.length ? end : null,
    };
  }
  check(typeof id === "string" && /^[\w:-]{1,64}$/.test(id));
  if (op === "thread" || op === "read") {
    fields("id", "offset");
    const d =
      op === "thread"
        ? await call("get_thread", { threadId: id, messageFormat: "MINIMAL" })
        : await call("get_message", {
            messageId: id,
            messageFormat: "PLAIN_TEXT",
          });
    check(d.id === id, "unexpected_id");
    if (op === "thread") {
      const rows = d.messages ?? [],
        end = offset + 8;
      return {
        status: "ready",
        items: rows.slice(offset, end).map(summary),
        next: end < rows.length ? end : null,
      };
    }
    const body = Array.from(String(d.plaintextBody ?? "")),
      end = offset + 8000;
    return {
      status: "ready",
      message: summary(d),
      body: body.slice(offset, end).join(""),
      next: end < body.length ? end : null,
    };
  }
  check(["archive", "label", "unlabel", "file"].includes(op));
  if (op === "archive") fields("id");
  else {
    fields("id", "label");
    check(/^Label_\d+$/.test(label));
  }
  const add = op === "file" || op === "label" ? [label] : [],
    remove =
      op === "file" || op === "archive"
        ? ["INBOX"]
        : op === "unlabel"
          ? [label]
          : [];
  const d = await call("update_message_labels", {
    messageId: id,
    addLabelIds: add.length ? add : undefined,
    removeLabelIds: remove.length ? remove : undefined,
  });
  check(d.messageId === id);
  const m = await call("get_message", {
    messageId: id,
    messageFormat: "MINIMAL",
  });
  check(
    m.id === id &&
      Array.isArray(m.labelIds) &&
      m.labelIds.every((x: unknown) => typeof x === "string") &&
      add.every((x) => m.labelIds.includes(x)) &&
      remove.every((x) => !m.labelIds.includes(x)),
  );
  return { status: "updated", id };
}
export async function execute(
  r: Row,
  secret: string,
  signal: AbortSignal,
  permitted: () => Promise<boolean>,
) {
  const slot = slotFor(r);
  return run(slot, secret, signal, permitted, (call) => handle(r, call));
}
