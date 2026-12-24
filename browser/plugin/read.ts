import { createConnection } from "node:net";
export function read(input: object, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve) => {
    const socket = createConnection({
      path: "/run/raccoon-browser.sock",
      signal,
    });
    let raw = "";
    function done(data?: string) {
      socket.destroy();
      resolve(
        data ??
          JSON.stringify({
            error: "Browser unavailable or busy.",
          }),
      );
    }
    socket.setTimeout(76000, () => done());
    socket.setEncoding("utf8");
    socket.once("error", () => done());
    socket.once("close", () => done());
    socket.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 32000) done();
    });
    socket.once("end", () => {
      try {
        done(JSON.stringify(JSON.parse(raw)));
      } catch {
        done();
      }
    });
    socket.write(JSON.stringify(input) + "\n");
  });
}
