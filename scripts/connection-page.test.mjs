import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { resolve } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import {
  openPage,
  PHONE,
  DESKTOP,
  owner,
} from "@earendil-works/pi-roam/v1/testing";
for (const [id, viewport] of [
  ["gmail", DESKTOP],
  ["calendar", PHONE],
])
  test(
    `Google controls: ${id}`,
    { skip: !process.env.CHROMIUM_BIN },
    async () => {
      const page = await openPage(
        {
          plugins: [resolve(import.meta.dirname, "..", id)],
          as: owner,
          viewport,
        },
        ctx,
      );
      const b = page.browser;
      try {
        if (viewport === DESKTOP)
          await b.call("Emulation.setEmulatedMedia", {
            features: [{ name: "prefers-color-scheme", value: "dark" }],
          });
        await page.open("/?modal=pi.chrome.me/raccoon-" + id);
        const wait = async (code) => {
          for (let i = 0; i < 80; i++) {
            if (await b.evaluate(code)) return;
            await delay(100);
          }
          throw Error(code);
        };
        await wait(
          `document.querySelectorAll('fieldset input[type=file]').length===2`,
        );
        assert.equal(
          await b.evaluate(
            `document.querySelector('fieldset button:last-child').disabled`,
          ),
          true,
        );
        await b.evaluate(
          `(()=>{const input=document.querySelector('fieldset input'); const t=new DataTransfer();t.items.add(new File(['{}'],'client_secret_synthetic_example_filename.json'));input.files=t.files;input.dispatchEvent(new Event('change',{bubbles:true}));input.closest('fieldset').scrollIntoView({block:'center'});return true})()`,
        );
        await wait(
          `document.body.innerText.includes('Change file') && !document.querySelector('fieldset button:last-child').disabled`,
        );
        await delay(350);
        if (process.env.SHOTS)
          await b.screenshot(process.env.SHOTS + "/" + id + ".png");
        assert.ok(
          await b.evaluate(
            `Array.from(document.querySelectorAll('fieldset')).every(x=>x.scrollWidth<=x.clientWidth+1&&x.getBoundingClientRect().right<=innerWidth)`,
          ),
        );
      } catch (e) {
        console.error(
          await b.evaluate(
            `JSON.stringify([location.pathname+location.search,document.body.innerText.slice(-450),Array.from(document.querySelectorAll('button,[role]')).map(x=>x.role||x.tagName).slice(-20)])`,
          ),
          b.errors,
        );
        throw e;
      } finally {
        await page.close(ctx);
      }
    },
  );
