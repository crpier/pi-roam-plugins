import { randomUUID } from "node:crypto";
import { allowed, validRules } from "./policy.ts";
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
const ref = obj({ thing: ThingId, token: str(), rules: arr(str()) });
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
const Index = integration.local("index", {
  version: 2,
  params: {},
  members: {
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
export default defineFacet((host) => {
  thingServer(host, Account, { implement: () => ({}) });
  host.serve(
    Index,
    (_, self) => {
      const keys = self.table(Keys),
        permissions = self.table(Rules);
      return {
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
          let result: string;
          try {
            const input = JSON.parse(raw);
            const slot = slotFor(input);
            const ref = await index.read({ person, slot }, ctx);
            const permitted = async () => {
              if (!ref || (await check()) !== person) return false;
              const live = await index.read({ person, slot }, ctx);
              return (
                live?.thing === ref.thing &&
                live.token === ref.token &&
                allowed(slot, input.op, live.rules)
              );
            };
            const run = (secret: string) =>
              execute(
                input,
                secret,
                ctx.abortSignal
                  ? AbortSignal.any([
                      ctx.abortSignal,
                      AbortSignal.timeout(60000),
                    ])
                  : AbortSignal.timeout(60000),
                permitted,
              );
            result =
              ref &&
              ref.thing === (await until(account.thing, (id) => id !== "", ctx))
                ? !allowed(slot, input.op, ref.rules)
                  ? JSON.stringify({ status: "permission_denied" })
                  : await withSecret(
                      vault,
                      { thing: ref.thing, token: ref.token },
                      (bytes) => run(new TextDecoder().decode(bytes)),
                      ctx,
                    )
                : JSON.stringify({ status: "not_connected" });
            if (result.length > 32000) throw Error();
          } catch {
            result = JSON.stringify({
              status: "uncertain",
              error: "Unavailable. Do not retry automatically.",
            });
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
