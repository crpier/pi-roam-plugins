// Vendor the reviewed source into each independent install folder. Never run on install.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
const root = resolve(import.meta.dirname, "..");
const common = ["access", "owner", "http", "auth"];
const google = [...common, "google-auth", "google"];
const targets = { gmail: google, calendar: google, transcripts: common };
const write = process.argv[2] === "--write";
if (process.argv.length !== (write ? 3 : 2))
  throw Error("Usage: node scripts/provider-sdk.mjs [--write]");
for (const [dir, names] of Object.entries(targets)) {
  for (const name of names) {
    const source = `provider-sdk/${name}.ts`;
    const dest = `${dir}/${name}.ts`;
    const expected =
      `// Generated from ${source} by scripts/provider-sdk.mjs. Edit the source.\n` +
      readFileSync(resolve(root, source), "utf8");
    const file = resolve(root, dest);
    if (write) writeFileSync(file, expected);
    else if (readFileSync(file, "utf8") !== expected) {
      console.error(`Stale ${dest}; run node scripts/provider-sdk.mjs --write`);
      process.exitCode = 1;
    }
  }
}
