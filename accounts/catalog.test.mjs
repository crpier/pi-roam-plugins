import test from "node:test";
import assert from "node:assert/strict";
import { installed } from "./catalog.ts";

test("only unique known installed sections in stable order, never Accounts itself", () => {
  const mail = { name: "raccoon-gmail" };
  const video = { name: "raccoon-transcripts" };
  assert.deepEqual(
    installed([
      video,
      { name: "crpier-accounts" },
      mail,
      { name: "other" },
    ]).map((x) => x.section),
    [mail, video],
  );
  assert.deepEqual(installed([mail, mail]), []);
  assert.deepEqual(installed([]), []);
});
