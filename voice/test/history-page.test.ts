import {
  fauxAssistantMessage,
  fauxText,
} from "@earendil-works/pi-roam/v1/worker";
import { test } from "node:test";
import assert from "node:assert/strict";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import {
  openPage,
  PHONE,
  owner,
  TEST_MODEL_PROVIDER,
  testHarness,
} from "@earendil-works/pi-roam/v1/testing";
import { History } from "../contract.ts";
import { setTimeout as delay } from "node:timers/promises";
test(
  "phone settings can find, open and review only owner captions",
  { timeout: 45000, skip: !process.env.CHROMIUM_BIN },
  async () => {
    const page = await openPage(
      {
        plugins: [process.cwd(), TEST_MODEL_PROVIDER],
        as: owner,
        viewport: PHONE,
      },
      ctx,
    );
    try {
      const h = await testHarness(page.server, { plugins: [] }, ctx);
      try {
        const client = await page.server.client(page.as, ctx);
        const id = `${Date.now()}:${crypto.randomUUID()}`;
        const snapshot = JSON.stringify({
          id,
          origin: h.workspace,
          lines: [
            { role: "You", at: 10, text: "Fixture user" },
            { role: "Pi", at: 30, text: "Fixture assistant" },
            { role: "You", at: 50, text: "Fixture correction" },
          ],
          tasks: [],
          revision: 1,
          state: "ended",
        });
        await client.root(
          async (c) =>
            assert.equal(
              await (await c.get(History, {})).save({ snapshot }, c),
              true,
            ),
          ctx,
        );
        await page.open("/?modal=pi.chrome.me/voice");
        async function wait(code: string) {
          for (let i = 0; i < 80; i++) {
            if (await page.browser.evaluate(code)) return;
            await delay(100);
          }
          throw Error(
            "Missing " +
              code +
              " " +
              (await page.browser.evaluate(
                "document.body.innerText.slice(-250)",
              )),
          );
        }
        async function click(label: string) {
          await wait(
            `(()=>{const b=[...document.querySelectorAll('button')].find(x=>!x.disabled&&x.innerText.includes('${label}'));if(b)b.click();return !!b})()`,
          );
        }
        await wait(
          `!!document.querySelector('select[aria-label="Microphone"]') && document.body.innerText.includes('Test mic')`,
        );
        await page.browser.evaluate(
          `(()=>{const model=document.querySelector('select[aria-label="Voice model"]'); model.value='realtime';model.dispatchEvent(new Event('change',{bubbles:true}));return true})()`,
        );
        await wait(
          `!!document.querySelector('select[aria-label="Speech sensitivity"]') && !!document.querySelector('select[aria-label="Pause before replying"]')`,
        );
        await click("Browse calls");
        await click("Fixture user");
        await wait(`document.body.innerText.includes('Fixture assistant')`);
        assert.equal(
          await page.browser.evaluate(
            `document.body.innerText.split('Review for memory').length-1`,
          ),
          2,
        );
        await click("Review for memory");
        await wait(
          `document.querySelector('textarea[aria-label="Reviewed voice note"]')?.value==='Fixture user'`,
        );
        await click("Close review");
        await page.browser.evaluate(`(()=>{
          const inputs=[...document.querySelectorAll('label input[type=checkbox]')].filter(x=>x.closest('label').innerText.includes('Fixture'));
          if (inputs.length !== 2) throw Error('Expected only owner captions');
          inputs.reverse().forEach(x=>x.click()); return true;
        })()`);
        await click("Review selected notes");
        await wait(
          `document.querySelector('textarea[aria-label="Reviewed voice note"]')?.value==='Fixture user\\n\\nFixture correction'`,
        );
        h.respond([fauxAssistantMessage([fauxText("Noted")])]);
        await click("Send reviewed note");
        await wait(
          `document.body.innerText.includes("Sent to the original session.")`,
        );
      } finally {
        await h.close(ctx);
      }
    } finally {
      await page.close(ctx);
    }
  },
);
