import { cp, mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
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
    async (t) => {
      const tmp = await mkdtemp(resolve(tmpdir(), "google-test-"));
      t.after(() => rm(tmp, { recursive: true, force: true }));
      const plugin = resolve(tmp, id);
      await cp(resolve(import.meta.dirname, "..", id), plugin, {
        recursive: true,
        filter: (path) => !path.endsWith("/node_modules"),
      });
      const options = resolve(plugin, "options.ts");
      await writeFile(
        options,
        (await readFile(options, "utf8")).replace(
          /port: number = 4582[12];/,
          "port: number = 0;",
        ),
      );
      // Preserve the real setup RPC, vault and cancellation flow. Stub only
      // the final grant and probe in the disposable provider copy.
      const provider = resolve(plugin, "provider.ts");
      await writeFile(
        provider,
        (await readFile(provider, "utf8")).replace(
          "export { configure, testConnection };",
          `
      export const fixtureSetup:typeof configure = async (...args) => args[2]==='begin' && args[3]==='fixture' ? {secret:'fixture'} : configure(...args);
      export {fixtureSetup as configure};
      export async function fixtureTest(){return 'mcp.initialize · http_403 · SERVICE_DISABLED · gmailmcp.googleapis.com'}
      export {fixtureTest as testConnection};`,
        ),
      );
      const page = await openPage(
        {
          plugins: [plugin],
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
          `(()=>{const input=document.querySelector('fieldset input'); const t=new DataTransfer();t.items.add(new File([JSON.stringify({installed:{client_id:'fixture.apps.googleusercontent.com',client_secret:'synthetic'}})],'client_secret_synthetic_example_filename.json'));input.files=t.files;input.dispatchEvent(new Event('change',{bubbles:true}));input.closest('fieldset').scrollIntoView({block:'center'});return true})()`,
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
        await b.evaluate(
          `document.querySelector('fieldset button:last-child').click()`,
        );
        await wait(`!!document.querySelector('fieldset input[type=password]')`);
        await b.evaluate(
          `(()=>{const input=document.querySelector('fieldset input[type=password]');input.value='https://invalid.example/';input.closest('fieldset').querySelector('button').click();return true})()`,
        );
        await wait(
          `document.body.innerText.includes('Invalid return URL') && document.querySelector('fieldset input[type=password]').value===''`,
        );
        await b.evaluate(
          `document.querySelector('fieldset button:last-child').click()`,
        );
        await wait(
          `document.querySelectorAll('fieldset input[type=file]').length===2`,
        );
        await b.evaluate(
          `(()=>{const input=document.querySelector('fieldset input'); const t=new DataTransfer();t.items.add(new File(['fixture'],'synthetic.json'));input.files=t.files;input.dispatchEvent(new Event('change',{bubbles:true}));return true})()`,
        );
        await wait(`document.body.innerText.includes('Change file')`);
        await b.evaluate(
          `document.querySelector('fieldset button:last-child').click()`,
        );
        await wait(`document.body.innerText.includes('Test connection')`);
        await b.evaluate(
          `Array.from(document.querySelectorAll('fieldset button')).find(b=>b.textContent.includes('Test connection')).click()`,
        );
        await wait(`document.body.innerText.includes('SERVICE_DISABLED')`);
        assert.ok(
          await b.evaluate(
            `document.body.innerText.includes('Disconnect') && document.querySelector('fieldset').scrollWidth<=document.querySelector('fieldset').clientWidth+1`,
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
