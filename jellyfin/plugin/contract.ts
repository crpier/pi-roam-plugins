import { jellyfin } from "./plugin.ts";
export { jellyfin };
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
export const switches = ["analyze"] as const;
const base = toolSwitches(switches, "Jellyfin");
export const Jellyfin = jellyfin.thing("tools", {
  ...base,
  seed: {
    ...base.seed,
    input: { disabled: ["manage"] as ("analyze" | "manage")[] },
  },
});
