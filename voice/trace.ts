import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { directory, files } from "./journal.ts";
const arg = process.argv[2];
const names = await files();
if (arg === "--list") {
  for (const name of names)
    console.log(new Date(+name.slice(0, 13)).toISOString(), name.slice(14, -6));
} else {
  const matches = arg
    ? names.filter((n) => n.slice(14, -6).startsWith(arg))
    : names.slice(0, 1);
  if (matches.length !== 1)
    console.log(
      matches.length ? "Ambiguous call ID" : "No matching voice traces yet.",
    );
  else {
    const file = matches[0];
    console.log(file);
    const lines = (await readFile(join(directory, file), "utf8"))
      .trim()
      .split("\n");
    for (const line of lines) {
      try {
        const { seq, elapsed, event, at, ...fields } = JSON.parse(line);
        console.log(
          String(elapsed).padStart(7) + "ms",
          event,
          JSON.stringify(fields),
        );
      } catch {
        console.log("Incomplete trace row");
      }
    }
  }
}
