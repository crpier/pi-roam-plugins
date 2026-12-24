import { serveHistory } from "./archive.ts";
import { journal } from "./journal.ts";
import {
  defineFacet,
  PersonId,
  ThingId,
  str,
  obj,
  until,
  type Context,
  query,
  method,
  nul,
  union,
  arr,
} from "@earendil-works/pi-roam/v1";
import {
  admitOwner,
  OneThing,
  thingServer,
  serveSelections,
  makeWorkspace,
  Things,
} from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { Broker, Recent } from "./contract.ts";
import { exchange } from "./openai.ts";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { voice } from "./plugin.ts";
// A fixed thing gives Pi's vault a lifecycle for these secrets. No page or agent members.
const Account = voice.thing("account", {
  version: 1,
  seed: { name: "Pi Voice", input: {} },
  input: obj({}),
  ticks: {},
});
const Keys = voice.table("keys", {
  version: 1,
  columns: { person: PersonId, thing: ThingId, token: str() },
  key: ["person"],
});
const Index = voice.local("index", {
  version: 1,
  params: {},
  members: {
    read: method(
      obj({ person: PersonId }),
      union([obj({ thing: ThingId, token: str() }), nul()]),
    ),
    select: method(
      obj({ person: PersonId, thing: ThingId, token: union([str(), nul()]) }),
      arr(str()),
    ),
  },
});
export default defineFacet((host) => {
  serveHistory(host);
  serveSelections(host, [Recent]);
  const persist = journal();
  thingServer(host, Account, { implement: () => ({}) });
  host.serve(
    Index,
    (_params, self) => {
      const rows = self.table(Keys);
      return {
        read: ({ person }, ctx) =>
          self.tx(async (tx) => {
            const row = await tx.get(rows, { person });
            return row ? { thing: row.thing, token: row.token } : null;
          }, ctx),
        select: ({ person, thing, token }, ctx) =>
          self.tx(async (tx) => {
            const keep: string[] = [];
            for await (const row of tx.rows(rows, query(Keys)))
              if (row.thing === thing && row.person !== person)
                keep.push(row.token);
            if (token === null) tx.delete(rows, { person });
            else {
              tx.put(rows, { person, thing, token });
              keep.push(token);
            }
            return keep;
          }, ctx),
      };
    },
    { untraced: true },
  );
  // All owners share this one vault binding. Serialize token changes and orphan cleanup.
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
    Broker,
    (_params, principal, _admission, self) => {
      if (principal.kind !== "person") throw Error("Owner required");
      const person = principal.person;
      const index = self.get(Index, {});
      const vault = self.get(Secrets, {});
      const account = self.get(OneThing, { kind: Account.name });
      const read = (ctx: Context) => index.read({ person }, ctx);
      const binding = async (ctx: Context) =>
        await until(account.thing, (id) => id !== "", ctx);
      return {
        record: async ({ call, batch }) => {
          try {
            return await persist(call, JSON.parse(batch));
          } catch {
            return false;
          }
        },
        configured: (_, ctx) =>
          serial(async () => {
            const row = await read(ctx);
            if (!row) return false;
            return row.thing === (await binding(ctx));
          }),
        configure: ({ key }, ctx) =>
          serial(async () => {
            if (key && !/^sk-[!-~]{12,500}$/.test(key)) return false;
            const thing = await binding(ctx);
            let token: string | null = null;
            if (key) {
              const value = new TextEncoder().encode(key);
              try {
                token = await vault.put({ thing, value }, ctx);
              } finally {
                value.fill(0);
              }
            }
            // Select only after encryption succeeds. Preserve every other owner's credential.
            const tokens = await index.select({ person, thing, token }, ctx);
            await vault.keepOnly({ thing, tokens }, ctx);
            return true;
          }),
        connect: async (input, ctx) => {
          try {
            const row = await read(ctx);
            if (!row || row.thing !== (await binding(ctx)))
              return {
                error: "Add your OpenAI API key in Settings → Voice.",
                sdp: "",
              };
            return await withSecret(
              vault,
              { thing: row.thing, token: row.token },
              (bytes) => exchange(new TextDecoder().decode(bytes), input),
              ctx,
            );
          } catch {
            return {
              error:
                "Could not unlock the voice key. Check Pi’s vault or replace the key in Settings → Voice.",
              sdp: "",
            };
          }
        },
        create: async ({ name }, ctx) => {
          const things = await ctx.get(Things, {});
          return (
            await makeWorkspace(
              things,
              SessionWorkspace,
              {
                workspace: await things.pi({}, ctx),
                name,
                input: {},
                by: { kind: "person", person },
              },
              ctx,
            )
          ).workspace;
        },
      };
    },
    { admit: admitOwner, untraced: true },
  );
});
