import { test } from "node:test";
import assert from "node:assert/strict";
import {
  until,
  BACKGROUND_CONTEXT as context,
} from "@earendil-works/pi-roam/v1";
import {
  owner,
  testServer,
  testHarness,
  TEST_MODEL_PROVIDER,
  person,
  within,
} from "@earendil-works/pi-roam/v1/testing";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { Broker } from "../contract.ts";

test(
  "isolated Pi: owner key survives restart, can be unlocked and forgotten",
  { timeout: 60000 },
  async () => {
    let server = await testServer(
      { plugins: [process.cwd(), TEST_MODEL_PROVIDER] },
      context,
    );
    try {
      const me = await owner(server, context);
      const key = "sk-dummy-test-" + crypto.randomUUID();
      await server.host.root(async (ctx) => {
        const vault = await ctx.get(OneThing, { kind: FileVaultKind.name });
        await until(
          vault.thing,
          (id) => id !== "",
          within("initial vault provisioning", ctx),
        );
      }, context);
      const guest = await server.client(
        await person(server, { name: "Guest" }, context),
        context,
      );
      await assert.rejects(
        guest.root(
          async (ctx) => (await ctx.get(Broker, {})).configured({}, ctx),
          context,
        ),
      );
      const client = await server.client(me, context);
      await client.root(async (ctx) => {
        const api = await ctx.get(Broker, {});
        assert.equal(await api.configured({}, ctx), false);
        assert.equal(await api.configure({ key }, ctx), true);
        assert.equal(await api.configured({}, ctx), true);
      }, context);
      server = await server.restart(context);
      const h = await testHarness(server, { plugins: [] }, context);
      const next = await server.client(me, context);
      await next.root(async (ctx) => {
        const api = await ctx.get(Broker, {});
        assert.equal(await api.configured({}, ctx), true);
        // Invalid SDP is checked after unlocking and before any external network request.
        const result = await api.connect(
          {
            context: "{}",
            recovered: false,
            workspace: h.workspace,
            sdp: "invalid",
            model: "test",
            engine: "live",
            voice: "marin",
          },
          ctx,
        );
        assert.match(result.error, /Invalid offer/);
        assert.equal(await api.configure({ key: "" }, ctx), true);
        assert.equal(await api.configured({}, ctx), false);
      }, context);
      await h.close(context);
      server = await server.restart(context);
      const final = await server.client(me, context);
      await final.root(
        async (ctx) =>
          assert.equal(
            await (await ctx.get(Broker, {})).configured({}, ctx),
            false,
          ),
        context,
      );
      assert.deepEqual(server.errors, []);
    } finally {
      await server.close(context);
    }
  },
);
