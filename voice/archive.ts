import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { dialogue } from "./dialogue.ts";
import {
  PersonId,
  sessionOf,
  type WorkspaceId,
  lt,
  query,
  str,
  method,
  obj,
  forbidden,
  type FacetHost,
  type PiRoamPrincipal,
  type Context,
} from "@earendil-works/pi-roam/v1";
import { admitOwner } from "@earendil-works/pi-roam/v1/server";
import { voice } from "./plugin.ts";
import { History } from "./contract.ts";
import { parse, match, validId, type Hit } from "./history.ts";
import { ownerOnly } from "./audience.ts";
const Calls = voice.table("transcripts", {
  version: 1,
  key: ["key"],
  columns: { key: str(), body: str() },
});
const Store = voice.local("transcript-store", {
  version: 1,
  params: {},
  members: { run: method(obj({ person: PersonId, request: str() }), str()) },
});
export function serveHistory(host: FacetHost<PiRoamPrincipal>) {
  host.serve(
    Store,
    (_, self) => {
      const calls = self.table(Calls);
      return {
        run: ({ person, request }, ctx) =>
          self.tx(async (tx) => {
            const prefix = person + ":",
              cmd = JSON.parse(request);
            if (cmd.op === "find") {
              const hits: Hit[] = [];
              let before = "",
                count = 0;
              if (cmd.before && !validId(cmd.before))
                throw Error("Invalid cursor");
              for await (const row of tx.rows(
                calls,
                query(Calls)
                  .where((r) => lt(r.key, prefix + (cmd.before || "~")))
                  .orderBy((r) => r.key, "desc"),
              )) {
                if (!row.key.startsWith(prefix)) break;
                if (row.body) {
                  const hit = match(parse(row.body), cmd.q);
                  if (hit) hits.push(hit);
                }
                if (++count >= 32 || hits.length >= 10) {
                  before = row.key.slice(prefix.length);
                  break;
                }
              }
              return JSON.stringify({ hits, before });
            }
            const next = cmd.op === "save" ? parse(cmd.snapshot) : undefined,
              id = next?.id ?? cmd.id;
            if (!validId(id)) throw Error("Invalid ID");
            const key = prefix + id,
              old = await tx.get(calls, { key });
            if (next) {
              if (old) {
                if (!old.body) return "no";
                const prior = parse(old.body);
                if (prior.revision >= next.revision)
                  return old.body === cmd.snapshot ? "ok" : "no";
                if (
                  prior.state !== "partial" ||
                  prior.origin !== next.origin ||
                  prior.conversation !== next.conversation
                )
                  return "no";
              }
              tx.put(calls, { key, body: cmd.snapshot });
              return "ok";
            }
            if (cmd.op === "remove") {
              if (!old?.body) return "no";
              tx.put(calls, { key, body: "" });
              return "ok";
            }
            return old?.body || "";
          }, ctx),
      };
    },
    { untraced: true },
  );
  host.serve(
    History,
    (_, principal, _admission, self) => {
      if (principal.kind !== "person") throw forbidden("Owner only");
      const db = self.get(Store, {});
      const run = (op: string, input: object, ctx: Context) =>
        db.run(
          {
            person: principal.person,
            request: JSON.stringify({ op, ...input }),
          },
          ctx,
        );
      return {
        save: async (input, ctx) => {
          if ((await run("save", input, ctx)) !== "ok") return false;
          const doc = parse(input.snapshot);
          if (!doc.conversation || !doc.delivery) return true;
          const workspace = doc.origin as WorkspaceId;
          const { from, through } = doc.delivery;
          if (from === through) return true;
          if (!(await ownerOnly(workspace, ctx))) return false;
          const chat = await ctx.get(AgentConversation, {
            session: sessionOf(workspace),
            conversation: doc.conversation as ConversationKey,
          });
          if (!chat.submit) return false;
          for (let i = from; i < through; i++) {
            const line = doc.lines[i]!;
            if (!line.text.trim()) continue;
            await chat.submit(
              {
                parts: [dialogue(doc.id.slice(14), i, line)],
                to: "people",
                whenBusy: "followUp",
                requestId: `voice:${doc.id}:${i}`,
              },
              ctx,
            );
          }
          return true;
        },
        read: (input, ctx) => run("read", input, ctx),
        find: (input, ctx) => run("find", input, ctx),
        remove: async (input, ctx) =>
          (await run("remove", input, ctx)) === "ok",
        review: async ({ id, workspace }, ctx) => {
          const raw = await run("read", { id }, ctx);
          return (
            !!raw &&
            parse(raw).origin === workspace &&
            (await ownerOnly(workspace, ctx))
          );
        },
      };
    },
    { admit: admitOwner, untraced: true },
  );
}
