import { health } from "./plugin.ts";
export { health };
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
export const switches = ["analyze"] as const;
const base = toolSwitches(switches, "Health Connect");
export const Health = health.thing("tools", {
  ...base,
  seed: {
    ...base.seed,
    input: { disabled: ["manage"] as ("analyze" | "manage")[] },
  },
});
