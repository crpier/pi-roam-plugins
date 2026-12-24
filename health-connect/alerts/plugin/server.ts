import { createConnection } from "node:net";
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { admitOwner } from "@earendil-works/pi-roam/v1/server";
import { Inbox, type Rows } from "./contract.ts";
function send(op: string): Promise<Rows> {
  return new Promise((resolve, reject) => {
    const s = createConnection("/run/raccoon-inbox.sock");
    let raw = "";
    const fail = () => {
      s.destroy();
      reject(new Error("Inbox unavailable"));
    };
    s.setTimeout(3000, fail);
    s.setEncoding("utf8");
    s.on("error", fail);
    s.on("data", (v) => {
      raw += v;
      if (raw.length > 8192) fail();
    });
    s.once("end", () => {
      try {
        resolve(JSON.parse(raw));
      } catch {
        fail();
      }
    });
    s.write(op + "\n");
  });
}
export default defineFacet((host) =>
  host.serve(
    Inbox,
    () => ({
      list: () => send("list"),
      ack: ({ id }) => {
        if (!/^\d{1,15}$/.test(id)) throw Error("Invalid incident");
        return send("ack:" + id);
      },
    }),
    { admit: admitOwner },
  ),
);
