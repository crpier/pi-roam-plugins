import { randomUUID } from "node:crypto";
import { Consent, lifetime } from "./approval.ts";
import { reviews, operations, outcomeOf } from "./review.ts";
import { decision, validRules } from "./policy.ts";
import {
  defineFacet,
  withAbortSignal,
  int,
  type RequestId,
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
  RequestOutcomeOf,
  serveRequestTypes,
  OneThing,
  thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { integration, Tools, switches, accountSetup } from "./contract.ts";
import { sessionOwner } from "./owner.ts";
import { configure, execute, slotFor } from "./provider.ts";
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
const entry = obj({
  id: str(),
  at: int(),
  operation: str(),
  rule: str(),
  outcome: str(),
});
const Activity = integration.table("activity", {
  version: 1,
  columns: { person: PersonId, entries: json(arr(entry), { version: 1 }) },
  key: ["person"],
});
const Index = integration.local("index", {
  version: 3,
  params: {},
  members: {
    activity: method(
      obj({ person: PersonId, line: union([entry, nul()]) }),
      arr(entry),
    ),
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
  const review = reviews(lifetime);
  thingServer(host, Account, { implement: () => ({}) });
  host.serve(
    Index,
    (_, self) => {
      const history = self.table(Activity),
        keys = self.table(Keys),
        permissions = self.table(Rules);
      return {
        activity: ({ person, line }, ctx) =>
          self.tx(async (tx) => {
            const before = (await tx.get(history, { person }))?.entries ?? [];
            if (!line) return before;
            const entries = [line, ...before.filter((r) => r.id !== line.id)]
              .sort((a, b) => b.at - a.at)
              .slice(0, 50);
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
              rules: revision ? rules : [],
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
              rules: policy?.rules ?? [],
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
          const scope = { person, workspace, thing };
          const envelope = JSON.parse(raw);
          const ticket =
            typeof envelope.resume === "string" ? envelope.resume : undefined;
          const proposal = ticket ? review.claim(ticket, scope) : undefined;
          if (ticket && !proposal)
            return JSON.stringify({ status: "review_unavailable" });
          const input = proposal ? JSON.parse(proposal.raw) : envelope;
          const batch = input.batch === true;
          delete input.batch;
          const slot = slotFor(input);
          const ref = await index.read({ person, slot }, ctx);
          const rule = decision(slot, input.op, ref?.rules ?? []);
          const op = input.op === undefined ? "status" : input.op;
          const operation = operations.includes(op) ? op : "unsupported";
          const line = {
            id: ticket || randomUUID(),
            at: Date.now(),
            operation,
            rule: proposal ? "ask" : rule,
          };
          const log = async (outcome: string) => {
            await index.activity({ person, line: { ...line, outcome } }, ctx);
          };
          let dispatched = false;
          const perform = async (): Promise<string> => {
            const status = (status: string) => JSON.stringify({ status });
            if (
              !ref ||
              ref.thing !== (await until(account.thing, (id) => id !== "", ctx))
            )
              return status("not_connected");
            if (rule === "never") return status("permission_denied");
            if (proposal && ticket) {
              if (
                rule !== "ask" ||
                proposal.token !== ref.token ||
                proposal.revision !== ref.revision
              )
                return status("permission_denied");
              const request = envelope.request as RequestId;
              const deadline = AbortSignal.timeout(
                Math.max(1, proposal.expires - Date.now()),
              );
              const wait = withAbortSignal(
                ctx.abortSignal
                  ? AbortSignal.any([ctx.abortSignal, deadline])
                  : deadline,
                ctx,
              );
              const outcome = await until(
                (await ctx.get(RequestOutcomeOf, { request })).outcome,
                (o) => o.kind !== "open",
                wait,
              );
              if (!review.settle(ticket, outcome))
                return status(
                  outcome.kind === "expired" ? "expired" : "declined",
                );
            } else if (rule === "ask") {
              if (batch) return status("batch_requires_single");
              const id = review.open(scope, JSON.stringify(input), ref);
              line.id = id;
              return JSON.stringify({ status: "ask", ticket: id, person });
            }
            // The grant is for a single provider mutation, not every RPC a handler might issue.
            const permitted = async () => {
              if (proposal && Date.now() >= proposal.expires) return false;
              if ((await check()) !== person) return false;
              const live = await index.read({ person, slot }, ctx);
              return (
                live?.thing === ref.thing &&
                live.token === ref.token &&
                live.revision === ref.revision &&
                decision(slot, input.op, live.rules) === rule
              );
            };
            if (!(await permitted())) return status("permission_denied");
            await log("unconfirmed");
            dispatched = true;
            let used = false;
            const beforeWrite = async () => {
              if (used) return false;
              used = true;
              return permitted();
            };
            const timeout = AbortSignal.timeout(60000);
            return withSecret(
              vault,
              { thing: ref.thing, token: ref.token },
              (bytes) =>
                execute(
                  input,
                  new TextDecoder().decode(bytes),
                  ctx.abortSignal
                    ? AbortSignal.any([ctx.abortSignal, timeout])
                    : timeout,
                  beforeWrite,
                ),
              ctx,
            );
          };
          let result: string;
          try {
            result = await perform();
            if (result.length > 32000) throw Error();
            await log(
              JSON.parse(result).status === "ask"
                ? "requested"
                : outcomeOf(result),
            );
          } catch {
            const status = dispatched
              ? "uncertain"
              : proposal && Date.now() >= proposal.expires
                ? "expired"
                : "review_unavailable";
            result = JSON.stringify({
              status,
              error: "Do not retry automatically.",
            });
            await log(status).catch(() => {});
          } finally {
            if (ticket) review.remove(ticket);
          }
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
