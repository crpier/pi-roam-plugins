import assert from "node:assert/strict";
import test from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { testServer, owner } from "@earendil-works/pi-roam/v1/testing";
import { accountSetup } from "./contract.ts";

test("standalone Gmail never enables writes without a configured connection", async () => {
  const server = await testServer({ plugins: [import.meta.dirname] }, ctx);
  try {
    const client = await server.client(await owner(server, ctx), ctx);
    await client.root(async (c) => {
      const api = await c.get(accountSetup, {});
      for (const slot of ["mail", "labels"]) {
        assert.equal(
          await api.configure({ slot, action: "status", value: "" }, c),
          "empty",
        );
        assert.equal(
          await api.configure(
            {
              slot,
              action: "permissions",
              value: JSON.stringify({ revision: "fixture", rules: ["draft"] }),
            },
            c,
          ),
          "empty",
        );
      }
    }, ctx);
    assert.deepEqual(server.errors, []);
  } finally {
    await server.close(ctx);
  }
});
