import { randomUUID } from "node:crypto";
import { Consent } from "./approval.ts";
import { recent, reviewFlow } from "./review.ts";
import { lifetime } from "./review-contract.ts";
import {
  activityMethod,
  activityTable,
  waitForReview,
} from "./review-server.ts";
import {
  decision,
  scheduledDecision,
  defaults,
  operations,
  successStatuses,
  validRules,
} from "./policy.ts";
import {
  defineFacet,
  PersonId,
  ThingId,
  str,
  obj,
  until,
  query,
  method,
  nul,
  union,
  arr,
  json,
  forbidden,
  type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
  admitOwner,
  serveRequestTypes,
  OneThing,
  thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { integration, Tools, switches, accountSetup } from "./contract.ts";
import { sessionOwner } from "./owner.ts";
import {
  completeLimit,
  availability,
  configure,
  execute,
  slotFor,
  testConnection,
} from "./provider.ts";
import { slots } from "./options.ts";
const flags = integration.thingValue(
  Tools,
  "switches",
  switchesValue(switches),
);
const Account = integration.thing("account", {
  version: 1,
  seed: { name: "Connection", input: {} },
  input: obj({}),
  ticks: {},
});
const binding = obj({ person: PersonId, slot: str() });
const ref = obj({
  thing: ThingId,
  token: str(),
  revision: str(),
  rules: arr(str()),
});
const Keys = integration.table("keys", {
  version: 1,
  columns: { person: PersonId, slot: str(), thing: ThingId, token: str() },
  key: ["person", "slot"],
});
const Rules = integration.table("permissions", {
  version: 1,
  columns: {
    person: PersonId,
    slot: str(),
    revision: str(),
    rules: json(arr(str()), { version: 1 }),
  },
  key: ["person", "slot"],
});
const Videos = integration.table("videos", {
  version: 1,
  columns: { person: PersonId, source: str(), state: str(), value: str() },
  key: ["person", "source"],
});
const Activity = activityTable(integration);
const Index = integration.local("index", {
  version: 3,
  params: {},
  members: {
    cache: method(
      obj({
        person: PersonId,
        source: str(),
        expect: str(),
        state: str(),
        value: str(),
      }),
      obj({ state: str(), value: str() }),
    ),
    activity: activityMethod,
    policy: method(
      obj({
        person: PersonId,
        slot: str(),
        revision: str(),
        rules: arr(str()),
      }),
      obj({ revision: str(), rules: arr(str()) }),
    ),
    read: method(binding, union([ref, nul()])),
    select: method(
      obj({
        person: PersonId,
        slot: str(),
        thing: ThingId,
        token: union([str(), nul()]),
      }),
      arr(str()),
    ),
  },
});
function ordered(off: string[]) {
  return (["read", "manage"] as const).filter((k) => off.includes(k));
}
export default defineFacet((host, facet) => {
  serveRequestTypes(facet, [Consent]);
  const review = reviewFlow({
    lifetime,
    operations,
    successStatuses,
    maxResult: completeLimit,
  });
  thingServer(host, Account, { implement: () => ({}) });
  host.serve(
    Index,
    (_, self) => {
      const history = self.table(Activity),
        videos = self.table(Videos),
        keys = self.table(Keys),
        permissions = self.table(Rules);
      return {
        cache: ({ person, source, expect, state, value }, ctx) =>
          self.tx(async (tx) => {
            const row = await tx.get(videos, { person, source });
            if (expect === "presence")
              return {
                state: row?.state === "ready" ? "ready" : "",
                value: "",
              };
            if ((row?.state ?? "") === expect) {
              if (state) tx.put(videos, { person, source, state, value });
              else tx.delete(videos, { person, source });
              return { state, value };
            }
            return { state: row?.state ?? "", value: row?.value ?? "" };
          }, ctx),
        activity: ({ person, line }, ctx) =>
          self.tx(async (tx) => {
            const before = (await tx.get(history, { person }))?.entries ?? [];
            if (!line) return before;
            const entries = recent(before, line);
            tx.put(history, { person, entries });
            return entries;
          }, ctx),
        policy: ({ person, slot, revision, rules }, ctx) =>
          self.tx(async (tx) => {
            const key = { person, slot };
            const prev = await tx.get(permissions, key);
            if (
              revision &&
              (!prev || revision !== prev.revision || !validRules(slot, rules))
            )
              throw forbidden("Refresh permissions");
            if (!revision && prev)
              return { revision: prev.revision, rules: prev.rules };
            const next = {
              revision: randomUUID(),
              rules: revision ? rules : defaults(slot),
            };
            tx.put(permissions, { ...key, ...next });
            return next;
          }, ctx),
        read: (input, ctx) =>
          self.tx(async (tx) => {
            const r = await tx.get(keys, input);
            if (!r) return null;
            const policy = await tx.get(permissions, input);
            return {
              thing: r.thing,
              token: r.token,
              revision: policy?.revision ?? "",
              rules: policy?.rules ?? defaults(input.slot),
            };
          }, ctx),
        select: ({ person, slot, thing, token }, ctx) =>
          self.tx(async (tx) => {
            const keep: string[] = [];
            for await (const r of tx.rows(keys, query(Keys)))
              if (r.thing === thing && (r.person !== person || r.slot !== slot))
                keep.push(r.token);
            tx.delete(permissions, { person, slot });
            if (token === null) tx.delete(keys, { person, slot });
            else {
              tx.put(keys, { person, slot, thing, token });
              keep.push(token);
            }
            return keep;
          }, ctx),
      };
    },
    { untraced: true },
  );
  // One vault binding per plugin. Serialize changes so keepOnly preserves every other slot/owner.
  let queue = Promise.resolve();
  function serial<T>(work: () => Promise<T>) {
    const result = queue.then(work);
    queue = result.then(
      () => {},
      () => {},
    );
    return result;
  }
  host.serve(
    accountSetup,
    (_, principal, _a, self) => {
      if (principal.kind !== "person") throw forbidden("Owner required");
      const person = principal.person,
        index = self.get(Index, {}),
        vault = self.get(Secrets, {}),
        account = self.get(OneThing, { kind: Account.name });
      return {
        configure: ({ action, slot, value }, ctx) =>
          serial(async () => {
            try {
              if (action === "preview")
                return JSON.stringify(review.preview(value, person));
              if (action === "activity")
                return JSON.stringify(
                  await index.activity({ person, line: null }, ctx),
                );
              if (!slots.some((x) => x.id === slot)) return "invalid";
              const thing = await until(account.thing, (id) => id !== "", ctx);
              const current = await index.read({ person, slot }, ctx);
              if (action === "permissions") {
                if (current?.thing !== thing) return "empty";
                const { revision, rules } = value
                  ? JSON.parse(value)
                  : { revision: "", rules: [] };
                if (
                  typeof revision !== "string" ||
                  (value && !revision) ||
                  !validRules(slot, rules)
                )
                  return "invalid";
                return JSON.stringify(
                  await index.policy({ person, slot, revision, rules }, ctx),
                );
              }
              if (action === "status")
                return current?.thing === thing ? "configured" : "empty";
              if (action === "test") {
                if (current?.thing !== thing) return "empty";
                const timeout = AbortSignal.timeout(30000);
                return await withSecret(
                  vault,
                  { thing, token: current.token },
                  (bytes) =>
                    testConnection(
                      slot,
                      new TextDecoder().decode(bytes),
                      ctx.abortSignal
                        ? AbortSignal.any([ctx.abortSignal, timeout])
                        : timeout,
                    ),
                  ctx,
                );
              }
              if (current?.thing === thing && action !== "remove")
                return "already configured";
              const result = await configure(
                person,
                slot,
                action,
                value,
                ctx.abortSignal
                  ? AbortSignal.any([
                      ctx.abortSignal,
                      AbortSignal.timeout(60000),
                    ])
                  : AbortSignal.timeout(60000),
              );
              if ("message" in result) return result.message;
              let token: string | null = null;
              if (result.secret !== null) {
                const bytes = new TextEncoder().encode(result.secret);
                try {
                  token = await vault.put({ thing, value: bytes }, ctx);
                } finally {
                  bytes.fill(0);
                }
              }
              const tokens = await index.select(
                { person, thing, slot, token },
                ctx,
              );
              await vault.keepOnly({ thing, tokens }, ctx);
              return token ? "configured" : "empty";
            } catch {
              return "Setup failed. Check permissions and vault, then refresh.";
            }
          }),
      };
    },
    { admit: admitOwner, untraced: true },
  );
  thingServer(host, Tools, {
    values: [flags],
    making: async ({ thing, input }, ctx) => {
      await flags.start(thing, [...input.disabled], ctx);
    },
    implement: ({ thing, caller, self }) => {
      const settings = flags.at(self, thing),
        index = self.get(Index, {}),
        vault = self.get(Secrets, {}),
        account = self.get(OneThing, { kind: Account.name });
      return {
        disabled: () => self.derive([settings.value], ([off]) => ordered(off)),
        switchTool: async ({ tool, on }, ctx) => {
          let result: string[] = [];
          await settings.update(
            (off) =>
              (result = on
                ? off.filter((t) => t !== tool)
                : [...new Set([...off, tool])]),
            ctx,
          );
          return ordered(result);
        },
        run: async (raw, ctx) => {
          if (caller.kind !== "agent") throw forbidden("Session required");
          const workspace = String(caller.session) as WorkspaceId;
          const check = async () =>
            !settings.value.value.includes("read") &&
            (await sessionOwner(workspace, ctx));
          const person = await check();
          if (!person) throw forbidden("Owner-only session required");
          // Only the trusted worker constructs this envelope. Do not infer the origin
          // from provider arguments, model text, a workspace name or an owner-only ACL.
          const envelope = JSON.parse(raw);
          const source = envelope?.source;
          if (
            source?.person !== person ||
            !["interactive", "scheduled"].includes(source.kind) ||
            !envelope.args ||
            typeof envelope.args !== "object"
          )
            throw forbidden("Unknown run origin");
          const scheduled = source.kind === "scheduled";
          if (scheduled && "resume" in envelope.args)
            throw forbidden("No scheduled approvals");
          const result = await review.run(JSON.stringify(envelope.args), {
            scope: { person, workspace, thing },
            authorized: async () => (await check()) === person,
            lookup: async (input) => {
              const slot = slotFor(input);
              const ref = await index.read({ person, slot }, ctx);
              if (
                !ref ||
                ref.thing !==
                  (await until(account.thing, (id) => id !== "", ctx))
              )
                return null;
              return {
                ...ref,
                rule: scheduled
                  ? scheduledDecision(
                      slot,
                      input.op === undefined ? "status" : input.op,
                      ref.rules,
                    )
                  : decision(slot, input.op, ref.rules),
              };
            },
            wait: (request, expires) => waitForReview(ctx, request, expires),
            record: async (line) => {
              await index.activity(
                {
                  person,
                  line: scheduled
                    ? { ...line, operation: "scheduled:" + line.operation }
                    : line,
                },
                ctx,
              );
            },
            dispatch: async (input, ref, beforeWrite) => {
              const timeout = AbortSignal.timeout(60000);
              if (input.op === "availability") {
                const result = await availability(
                  input.ids,
                  ctx.abortSignal
                    ? AbortSignal.any([ctx.abortSignal, timeout])
                    : timeout,
                  (source) =>
                    index.cache(
                      {
                        person,
                        source,
                        expect: "presence",
                        state: "",
                        value: "",
                      },
                      ctx,
                    ),
                );
                return (await beforeWrite())
                  ? result
                  : JSON.stringify({ status: "permission_denied" });
              }
              return withSecret(
                vault,
                { thing: ref.thing, token: ref.token },
                (bytes) =>
                  execute(
                    {
                      ...input,
                      url: input.url as string,
                      cacheOnly: input.op === "cache",
                      pollOnly: input.op === "poll",
                    },
                    new TextDecoder().decode(bytes),
                    ctx.abortSignal
                      ? AbortSignal.any([ctx.abortSignal, timeout])
                      : timeout,
                    (source, expect, state, value) =>
                      index.cache(
                        { person, source, expect, state, value },
                        ctx,
                      ),
                    beforeWrite,
                  ),
                ctx,
              );
            },
          });
          if ((await check()) !== person)
            throw forbidden(
              "Access changed. Verify any changes before retrying.",
            );
          return result;
        },
      };
    },
  });
});
