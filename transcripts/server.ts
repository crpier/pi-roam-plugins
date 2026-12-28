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
import { completeLimit, configure, execute, slotFor } from "./provider.ts";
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
const ref = obj({ thing: ThingId, token: str() });
const Keys = integration.table("keys", {
  version: 1,
  columns: { person: PersonId, slot: str(), thing: ThingId, token: str() },
  key: ["person", "slot"],
});
const Videos = integration.table("videos", {
  version: 1,
  columns: { person: PersonId, source: str(), state: str(), value: str() },
  key: ["person", "source"],
});
const Index = integration.local("index", {
  version: 1,
  params: {},
  members: {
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
        videos = self.table(Videos);
      return {
        read: (input, ctx) =>
          self.tx(async (tx) => {
            const r = await tx.get(keys, input);
            return r ? { thing: r.thing, token: r.token } : null;
          }, ctx),
        select: ({ person, slot, thing, token }, ctx) =>
          self.tx(async (tx) => {
            const keep: string[] = [];
            for await (const r of tx.rows(keys, query(Keys)))
              if (r.thing === thing && (r.person !== person || r.slot !== slot))
                keep.push(r.token);
            if (token === null) tx.delete(keys, { person, slot });
            else {
              tx.put(keys, { person, slot, thing, token });
              keep.push(token);
            }
            return keep;
          }, ctx),
        cache: ({ person, source, expect, state, value }, ctx) =>
          self.tx(async (tx) => {
            const row = await tx.get(videos, { person, source });
            if ((row?.state ?? "") === expect) {
              if (state) tx.put(videos, { person, source, state, value });
              else tx.delete(videos, { person, source });
              return { state, value };
            }
            return { state: row?.state ?? "", value: row?.value ?? "" };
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
            const cache = (
              source: string,
              expect: string,
              state: string,
              value: string,
            ) => index.cache({ person, source, expect, state, value }, ctx);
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
                cache,
              );
            result =
              ref &&
              ref.thing === (await until(account.thing, (id) => id !== "", ctx))
                ? await withSecret(
                    vault,
                    ref,
                    (bytes) => run(new TextDecoder().decode(bytes)),
                    ctx,
                  )
                : JSON.stringify({ status: "not_connected" });
            if (
              result.length > (input.complete === true ? completeLimit : 32000)
            )
              throw Error();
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
