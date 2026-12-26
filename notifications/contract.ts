import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { app } from "./plugin.ts";
export const Recent = app.selection("recent", {
  kinds: [SessionWorkspace], depth: "below", sort: [{ by: "touchedAt", dir: "desc" }],
});
