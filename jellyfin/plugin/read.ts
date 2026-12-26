import { createConnection } from "node:net";
import { setTimeout as delay } from "node:timers/promises";

// One response per connection. Only transport failures are retryable. Never
// turn an interrupted or oversized answer into a successful empty dataset.
const failure = (error: string) => JSON.stringify({ error });
function attempt(
  path: string,
  input: object,
  signal?: AbortSignal,
): Promise<string | undefined> {
  return new Promise((resolve) => {
    const socket = createConnection({ path, signal });
    let raw = "";
    function end(data?: string) {
      socket.destroy();
      resolve(data);
    }
    socket.setTimeout(22000, () =>
      end(failure("Jellyfin reader timed out. Retry later.")),
    );
    socket.setEncoding("utf8");
    socket.once("error", () => end());
    socket.once("close", () => resolve(undefined));
    socket.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 24000)
        end(failure("Response too large. Reduce the page size."));
    });
    socket.once("end", () => {
      if (!raw.trim()) return end();
      try {
        const data = JSON.parse(raw);
        if (typeof data?.error === "string" || Array.isArray(data?.rows))
          return end(JSON.stringify(data));
      } catch {}
      end(failure("Invalid response from Jellyfin reader."));
    });
    socket.write(JSON.stringify(input) + "\n");
  });
}

// Share a FIFO within this Pi session, including concurrent Code Mode calls.
// Leave capacity for other sessions and for systemd to reap the last instance.
export function reader(path: string) {
  let tail = Promise.resolve();
  let pending = 0;
  return async (
    input: object,
    authorize: () => Promise<void>,
    signal?: AbortSignal,
  ) => {
    if (pending >= 32)
      return failure("Jellyfin request queue full. Retry later.");
    pending++;
    const result = tail.then(async () => {
      try {
        for (const wait of [0, 100, 300, 800]) {
          if (wait) await delay(wait, undefined, { signal });
          signal?.throwIfAborted();
          await authorize();
          signal?.throwIfAborted();
          const data = await attempt(path, input, signal);
          if (data !== undefined) return data;
        }
        return failure("Jellyfin reader busy or unavailable. Retry later.");
      } finally {
        pending--;
      }
    });
    tail = result.then(
      () => {},
      () => {},
    );
    return result;
  };
}
