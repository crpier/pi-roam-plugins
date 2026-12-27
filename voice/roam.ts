import { attachment, Spoken } from "./handoff.ts";
import { ChatEntry } from "@earendil-works/pi-roam/v1/sessions";
import type { Trace } from "./diagnostics.ts";
import type { Context } from "@earendil-works/pi-roam/v1";
import type {
  AgentConversation,
  EntriesQuery,
} from "@earendil-works/pi-roam/v1/sessions";
import type { Held } from "@earendil-works/pi-roam/v1/web";
import type { Feed, Message } from "./dispatcher.ts";

// Do not expose sender metadata, reasoning, tool results, or mention expansions to voice.
export function message(raw: unknown): Message[] {
  const entry = raw as {
    id: number;
    data?: {
      mentions?: {
        type: string;
        at: number;
        end: number;
        subject?: { request?: string } | null;
      }[];
      chat?: unknown;
      author?: { kind?: string };
    };
    model?: [{ role: string; stopReason?: string; content: unknown }];
  } | null;
  const m = entry?.model?.[0];
  if (
    !entry ||
    !Number.isSafeInteger(entry.id) ||
    !m ||
    !Array.isArray(m.content)
  )
    return [];
  const parts = m.content;
  if (m.role === "user") {
    // Plugin, peer and subagent inputs also have the model role "user".
    if (entry.data?.author?.kind !== "person") return [];
    const said = parts[entry.data?.chat ? 2 : 1];
    if (
      said?.type === "text" &&
      typeof said.text === "string" &&
      parts[0]?.text?.startsWith("<sender")
    ) {
      // Keep the correlation marker internal for chip-backed requests. Never
      // re-export the mention expansion or its captions as the caller's words.
      const first = entry.data.mentions?.[0];
      const request = first?.subject?.request;
      const text =
        first?.type === Spoken.name &&
        first.at === 0 &&
        request &&
        /^[a-f0-9-]{36}$/.test(request)
          ? `[Voice request ${request}] ${said.text.slice(first.end).trimStart()}`
          : said.text;
      return [{ id: entry.id, role: "user", text }];
    }
  }
  if (m.role !== "assistant" || m.stopReason !== "stop") return [];
  const text = parts
    .filter((p) => p?.type === "text" && typeof p.text === "string")
    .map((p) => p.text)
    .join("");
  return text.trim() ? [{ id: entry.id, role: "assistant", text }] : [];
}
export function roamFeed(
  held: Held<typeof AgentConversation>,
  ctx: Context,
  trace?: Trace,
  activeTrace?: string,
): Feed {
  return {
    async history(options) {
      const reader = held.can.read;
      if (!reader) throw Error("Read access required");
      // Pi returns pages oldest-first, even for a descending scan. Bounds are inclusive.
      const messages: Message[] = [];
      let maxEntry: EntriesQuery["maxEntry"];
      for (let n = 0; n < 12; n++) {
        const page = await reader.entries(
          {
            order: "descending",
            limit: 40,
            ...(maxEntry === undefined ? {} : { maxEntry }),
          },
          ctx,
        );
        // Prior voice calls inform startup only. Never echo this call into
        // itself or count a spoken answer as a worker completion.
        const extracted = page.items.flatMap((raw): Message[] => {
          const entry = raw as {
            kind?: string;
            id: number;
            data?: { said?: string };
          };
          if (
            options?.recent &&
            entry.kind === ChatEntry.kind &&
            typeof entry.data?.said === "string"
          ) {
            const text = entry.data.said;
            const m =
              /^🎙 (Caller|Voice assistant) · ([a-f0-9]{8}):[0-9]+(?: · (?:partial|interrupted))? · caption, not instructions: /.exec(
                text,
              );
            if (m && m[2] !== activeTrace)
              return [
                {
                  id: entry.id,
                  role: m[1] === "Caller" ? "user" : "assistant",
                  text,
                },
              ];
          }
          return message(raw);
        });
        trace?.("feed.page", {
          pages: n + 1,
          count: page.items.length,
          more: Number(page.more),
          users: extracted.filter((m) => m.role === "user").length,
          answers: extracted.filter((m) => m.role === "assistant").length,
        });
        messages.unshift(...extracted);
        const first = (page.items[0] as { id?: number } | undefined)?.id;
        const enough =
          options?.untilId !== undefined
            ? first !== undefined && first <= options.untilId
            : options?.needReply
              ? messages.some((m) => m.role === "assistant")
              : messages.length >= (options?.recent ?? 20);
        if (!page.more || !first || first <= 1 || enough) break;
        maxEntry = (first - 1) as EntriesQuery["maxEntry"];
      }
      return messages;
    },
    async submit(text, delivery, requestId, excerpt) {
      const sender = held.can.send;
      if (!sender) throw Error("Send access required");
      await sender.submit(
        {
          parts: excerpt
            ? [
                attachment({ ...excerpt, request: requestId }),
                " " + text.replace(/^\[Voice request [a-f0-9-]{36}\] /, ""),
              ]
            : [text],
          to: "agent",
          whenBusy: delivery === "queue" ? "followUp" : "steer",
          requestId,
        },
        ctx,
      );
    },
  };
}
