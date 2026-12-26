import { youtube } from "./plugin.ts";
export { youtube };
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
export const switches = ["analyze"] as const;
const base = toolSwitches(switches, "YouTube");
export const YouTube = youtube.thing("tools", {
  ...base,
  seed: {
    ...base.seed,
    input: { disabled: ["manage"] as ("analyze" | "manage")[] },
  },
});
