import { mkdir, readdir, open, unlink } from "node:fs/promises";
import { constants } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { clean } from "./diagnostics.ts";
export const directory = join(homedir(), ".local", "state", "pi-roam-voice");
const uuid =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export async function files(dir = directory) {
  const names = await readdir(dir).catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return [];
    throw e;
  });
  return names
    .filter(
      (name) =>
        /^\d{13}-/.test(name) &&
        name.endsWith(".jsonl") &&
        uuid.test(name.slice(14, -6)),
    )
    .sort()
    .reverse();
}
export function journal(dir = directory, limit = 20, maxBytes = 512 * 1024) {
  let queue = Promise.resolve();
  async function append(id: string, batch: unknown) {
    if (
      !uuid.test(id) ||
      !Array.isArray(batch) ||
      !batch.length ||
      batch.length > 32
    )
      return false;
    const rows = batch.map(clean);
    if (rows.some((r) => !r)) return false;
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const names = await files(dir);
    const existing = names.find((file) => file.endsWith("-" + id + ".jsonl"));
    const at = Date.now();
    const filename = existing ?? `${at}-${id}.jsonl`;
    const text = rows
      .map((row) => JSON.stringify({ at, ...row }) + "\n")
      .join("");
    const handle = await open(
      join(dir, filename),
      constants.O_APPEND |
        constants.O_WRONLY |
        constants.O_CREAT |
        constants.O_NOFOLLOW,
      0o600,
    );
    try {
      if ((await handle.stat()).size + Buffer.byteLength(text) > maxBytes)
        return false;
      await handle.writeFile(text);
    } finally {
      await handle.close();
    }
    if (!existing)
      for (const stale of names.slice(limit - 1))
        await unlink(join(dir, stale));
    return true;
  }
  return (id: string, batch: unknown) => {
    const job = queue.then(() => append(id, batch)).catch(() => false);
    queue = job.then(() => {});
    return job;
  };
}
