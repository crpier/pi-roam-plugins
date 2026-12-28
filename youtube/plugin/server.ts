import { randomUUID } from "node:crypto";
import {
  arr,
  bool,
  defineFacet,
  forbidden,
  method,
  obj,
  PersonId,
  str,
  type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { admitOwner, thingServer } from "@earendil-works/pi-roam/v1/server";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { youtube, YouTube, switches, setup } from "./contract.ts";
import { sessionOwner } from "./owner.ts";
import { activityTable, activityMethod } from "./review-server.ts";
import { recent } from "./review.ts";
import { feeds, feedFor, summarize } from "./feeds.ts";
import { reader } from "./read.ts";
const flags = youtube.thingValue(YouTube, "switches", switchesValue(switches));
const Activity = activityTable(youtube);
const Access = youtube.table("access", {
  version: 1,
  columns: { person: PersonId, feed: str(), enabled: bool(), revision: str() },
  key: ["person", "feed"],
});
const Index = youtube.local("index", {
  version: 1,
  params: {},
  members: {
    activity: activityMethod,
    policy: method(
      obj({ person: PersonId, feed: str(), mode: str(), revision: str() }),
      obj({ enabled: bool(), revision: str() }),
    ),
  },
});
export default defineFacet((host) => {
  const query = reader("/run/raccoon-youtube.sock");
  host.serve(
    Index,
    (_, self) => {
      const history = self.table(Activity),
        access = self.table(Access);
      return {
        activity: ({ person, line }, ctx) =>
          self.tx(async (tx) => {
            const before = (await tx.get(history, { person }))?.entries ?? [];
            if (!line) return before;
            const entries = recent(before, line);
            tx.put(history, { person, entries });
            return entries;
          }, ctx),
        policy: ({ person, feed, mode, revision }, ctx) =>
          self.tx(async (tx) => {
            if (!feeds.some((f) => f.id === feed))
              throw forbidden("Unknown feed");
            const key = { person, feed };
            const prior = await tx.get(access, key);
            // The previous plugin already allowed on-request reads under the analyze switch.
            const current = {
              enabled: prior?.enabled ?? true,
              revision: prior?.revision ?? "initial",
            };
            if (mode === "read") return current;
            if (
              !["allow", "deny"].includes(mode) ||
              revision !== current.revision
            )
              throw forbidden("Refresh permissions");
            const next = { enabled: mode === "allow", revision: randomUUID() };
            tx.put(access, { ...key, ...next });
            return next;
          }, ctx),
      };
    },
    { untraced: true },
  );
  host.serve(
    setup,
    (_, principal, _a, self) => {
      if (principal.kind !== "person") throw forbidden("Owner only");
      const person = principal.person,
        index = self.get(Index, {});
      return {
        status: async (_, ctx) => {
          const timeout = AbortSignal.timeout(12000);
          const signal = ctx.abortSignal
            ? AbortSignal.any([ctx.abortSignal, timeout])
            : timeout;
          const results = [];
          for (const feed of feeds) {
            const raw = await query(
              { view: feed.id },
              async () => {},
              signal,
            ).catch(() => "{}");
            const policy = await index.policy(
              { person, feed: feed.id, mode: "read", revision: "" },
              ctx,
            );
            results.push({ ...summarize(feed, raw), ...policy });
          }
          return JSON.stringify(results);
        },
        access: async (input, ctx) =>
          JSON.stringify(await index.policy({ ...input, person }, ctx)),
        activity: async (_, ctx) =>
          JSON.stringify(await index.activity({ person, line: null }, ctx)),
      };
    },
    { admit: admitOwner, untraced: true },
  );
  thingServer(host, YouTube, {
    values: [flags],
    making: async ({ thing, input }, ctx) => {
      await flags.start(thing, [...input.disabled], ctx);
    },
    implement: ({ thing, self, caller }) => {
      const settings = flags.at(self, thing),
        index = self.get(Index, {});
      const ordered = (off: string[]) =>
        ([...switches, "manage"] as const).filter((s) => off.includes(s));
      return {
        disabled: () => self.derive([settings.value], ([off]) => ordered(off)),
        switchTool: async ({ tool, on }, ctx) => {
          let result = ordered([]);
          await settings.update(
            (off) =>
              (result = ordered(
                on ? off.filter((t) => t !== tool) : [...off, tool],
              )),
            ctx,
          );
          return result;
        },
        run: async (raw, ctx) => {
          if (caller.kind !== "agent") throw forbidden("Session required");
          const workspace = String(caller.session) as WorkspaceId;
          const person = await sessionOwner(workspace, ctx);
          const args = JSON.parse(raw),
            input = args?.input,
            feed = feedFor(input?.view);
          if (
            !person ||
            person !== args?.person ||
            !feed ||
            settings.value.value.includes("analyze")
          )
            throw forbidden("Owner request required");
          const policy = () =>
            index.policy(
              { person, feed: feed.id, mode: "read", revision: "" },
              ctx,
            );
          const initial = await policy();
          const id = randomUUID(),
            at = Date.now();
          const log = (outcome: string) =>
            index.activity(
              {
                person,
                line: {
                  id,
                  at,
                  operation: input.view,
                  rule: initial.enabled ? "allow" : "never",
                  outcome,
                },
              },
              ctx,
            );
          if (!initial.enabled) {
            await log("permission_denied");
            throw forbidden("YouTube feed disabled");
          }
          const check = async () => {
            const live = await policy();
            if (
              !live.enabled ||
              live.revision !== initial.revision ||
              settings.value.value.includes("analyze") ||
              (await sessionOwner(workspace, ctx)) !== person
            )
              throw forbidden("Access changed");
          };
          await log("requested");
          try {
            const result = await query(input, check, ctx.abortSignal);
            await check();
            await log(JSON.parse(result).error ? "failed" : "completed");
            return result;
          } catch (e) {
            await log("failed").catch(() => {});
            throw e;
          }
        },
      };
    },
  });
});
