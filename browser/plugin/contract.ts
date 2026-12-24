import { browser } from "./plugin.ts";
export { browser };
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
export const switches = ["read"] as const;
const base = toolSwitches(switches, "Signed-in Browser");
export const Browser = browser.thing("tools", {
  ...base,
  seed: {
    ...base.seed,
    input: { disabled: ["manage"] as ("read" | "manage")[] },
  },
});
