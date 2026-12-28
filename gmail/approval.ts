import { editor, obj, str } from "@earendil-works/pi-roam/v1";
import { gmail } from "./plugin.ts";
export const lifetime = 300_000;
export const Consent = gmail.request("confirm-change", {
  version: 1,
  input: obj({ ticket: str({ max: 64 }) }),
  answer: obj({ confirmation: str({ max: 64 }) }),
  raisedBy: "agents",
  workerRaise: true,
  notice: false,
  answeredBy: { atLeast: editor },
  lasts: lifetime,
  describe: () => "Review a Gmail change",
  waiting: "Waiting for Gmail approval",
});
