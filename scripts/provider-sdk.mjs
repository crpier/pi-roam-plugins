// Vendor the reviewed source into each independent install folder. Never run on install.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
const root = resolve(import.meta.dirname, "..");
const common = ["access", "owner", "http", "auth"];
const google = [
  ...common,
  "google-errors",
  "server",
  "setup.tsx",
  "google-auth",
  "google",
  "google-controls.tsx",
];
const reviewed = [
  "review",
  "origin",
  "rules",
  "permissions.tsx",
  "overview.tsx",
  "review-contract",
  "review-server",
  "review-worker",
  "review-web.tsx",
];
const targets = {
  "youtube/plugin": ["owner", "origin", "review", "review-server"],
  gmail: [...google, ...reviewed],
  calendar: [...google, ...reviewed],
  transcripts: [...common, ...reviewed],
};
const write = process.argv[2] === "--write";
if (process.argv.length !== (write ? 3 : 2))
  throw Error("Usage: node scripts/provider-sdk.mjs [--write]");
for (const [dir, names] of Object.entries(targets)) {
  for (const name of names) {
    const filename = name.endsWith(".tsx") ? name : `${name}.ts`;
    const source = `provider-sdk/${filename}`;
    const dest = `${dir}/${filename}`;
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
