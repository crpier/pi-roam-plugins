import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, cp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  BACKGROUND_CONTEXT as ctx,
  Request,
  RequestInbox,
} from "@earendil-works/pi-roam/v1";
import {
  testHarness,
  testServer,
  owner,
  TEST_MODEL_PROVIDER,
} from "@earendil-works/pi-roam/v1/testing";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-roam/v1/worker";
import { accountSetup } from "./contract.ts";
import { reviews } from "./review.ts";
import { decision, validRules } from "./policy.ts";

test("Ask cannot be combined with Allow or cross grant boundaries", () => {
  assert.equal(decision("mail", "draft", ["ask:draft"]), "ask");
  assert.equal(decision("mail", "file", ["ask:draft"]), "never");
  assert.equal(decision("labels", "rename", ["ask:manage"]), "ask");
  assert.equal(validRules("mail", ["draft", "ask:draft"]), false);
  assert.equal(validRules("mail", ["ask:manage"]), false);
});
test("only the bound caller can claim once and only the owner can approve", () => {
  const store = reviews(5000),
    scope = { person: "owner", workspace: "chat", thing: "tools" };
  const open = () =>
    store.open(scope, "{}", { thing: "fixture", revision: "v", token: "fake" });
  const ticket = open();
  assert.equal(store.preview(ticket, "other"), null);
  assert.equal(
    store.claim(ticket, { ...scope, workspace: "other" }),
    undefined,
  );
  assert.ok(store.claim(ticket, scope));
  assert.equal(store.claim(ticket, scope), undefined);
  const confirmation = store.preview(ticket, "owner").confirmation;
  const answer = {
    kind: "resolved",
    answers: [{ person: "owner", answer: { confirmation } }],
  };
  assert.equal(store.settle(ticket, answer), true);
  assert.equal(store.settle(ticket, answer), false);
  const next = open();
  store.claim(next, scope);
  assert.equal(store.settle(next, answer), false);
});

test("a late answer cannot recover an expired preview", (t) => {
  let now = 1000;
  t.mock.method(Date, "now", () => now);
  const store = reviews(5000),
    scope = { person: "owner", workspace: "chat", thing: "tools" };
  const ticket = store.open(scope, "{}", {
    thing: "fixture",
    revision: "v",
    token: "fake",
  });
  const { confirmation } = store.preview(ticket, "owner");
  store.claim(ticket, scope);
  now += 5001;
  assert.equal(store.preview(ticket, "owner"), null);
  assert.equal(
    store.settle(ticket, {
      kind: "resolved",
      answers: [{ person: "owner", answer: { confirmation } }],
    }),
    false,
  );
});

test("native Gmail request: owner preview, allow once, decline and content-free activity", async () => {
  const dir = await mkdtemp(join(tmpdir(), "gmail-review-"));
  let server, h;
  try {
    await cp(import.meta.dirname, dir, {
      recursive: true,
      filter: (f) => !f.endsWith("node_modules") && !f.endsWith(".mjs"),
    });
    await writeFile(
      join(dir, "provider.ts"),
      `
 export const slotFor=()=> 'mail';
 export async function testConnection(slot,secret){return slot==='mail'&&secret==='fixture'?'checked':'wrong binding'}
 export async function configure(){return {secret:'fixture'}}
 export async function execute(input,secret,signal,permitted){
   if(!await permitted())return JSON.stringify({status:'permission_denied'});
   return JSON.stringify({status:'draft_created',id:'synthetic'});
 }`,
    );
    server = await testServer({ plugins: [dir, TEST_MODEL_PROVIDER] }, ctx);
    const me = await owner(server, ctx);
    const client = await server.client(me, ctx);
    h = await testHarness(server, { plugins: [dir] }, ctx);
    await client.root(async (c) => {
      const setup = await c.get(accountSetup, {});
      const config = (action, value = "") =>
        setup.configure({ action, value, slot: "mail" }, c);
      assert.equal(await config("test"), "empty");
      assert.equal(await config("begin", "synthetic"), "configured");
      assert.equal(await config("test", "ignored"), "checked");
      const update = async (rules) => {
        const { revision } = JSON.parse(await config("permissions"));
        return JSON.parse(
          await config("permissions", JSON.stringify({ revision, rules })),
        );
      };
      await update(["ask:draft"]);
      const inbox = await c.get(RequestInbox, {});
      for (const choice of ["allow", "decline", "revoke"]) {
        h.respond([
          fauxAssistantMessage(
            [
              fauxToolCall("codemode", {
                code: 'return await tools.raccoon__gmail__tools__change({op:"draft",to:"fixture@example.com",subject:"Fixture",body:"private sample"})',
              }),
            ],
            { stopReason: "toolUse" },
          ),
          fauxAssistantMessage("Done"),
        ]);
        const running = h.ask("Draft the sample", ctx);
        let row;
        for (let i = 0; i < 100 && !row; i++) {
          const state = await Promise.race([
            running.then(() => "done"),
            delay(50, "waiting"),
          ]);
          if (state === "done") break;
          row = (await inbox.actionablePage({ limit: 5 }, c)).rows[0];
        }
        assert.ok(row, JSON.stringify(h.results()));
        assert.doesNotMatch(JSON.stringify(row), /private sample|fixture@/);
        const request = await c.get(Request, { request: row.request });
        const { ticket } = row.input;
        const preview = JSON.parse(await config("preview", ticket));
        assert.equal(JSON.parse(preview.raw).body, "private sample");
        if (choice === "revoke") await update([]);
        if (choice === "decline") await request.decline({}, c);
        else
          await request.answer(
            { answer: { confirmation: preview.confirmation } },
            c,
          );
        await running;
        const result = h.results().at(-1).text;
        assert.match(
          result,
          choice === "allow"
            ? /draft_created/
            : choice === "decline"
              ? /declined/
              : /permission_denied/,
        );
        assert.equal(await config("preview", ticket), "null");
      }
      const log = await config("activity");
      assert.doesNotMatch(log, /private sample|fixture|confirmation/);
      assert.deepEqual(
        JSON.parse(log).map((e) => e.outcome),
        ["permission_denied", "declined", "completed"],
      );
    }, ctx);
    assert.deepEqual(server.errors, []);
  } finally {
    await h?.close(ctx);
    await server?.close(ctx);
    await rm(dir, { recursive: true, force: true });
  }
});
