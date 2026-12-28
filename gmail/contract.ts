import { setupContract } from "./review-contract.ts";
import { method, str } from "@earendil-works/pi-roam/v1";
import { gmail } from "./plugin.ts";
export { gmail };
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
export const switches = ["read"] as const;
const base = toolSwitches(switches, "Gmail");
export const Gmail = gmail.thing("tools", {
  ...base,
  version: 2,
  methods: { ...base.methods, run: method(str({ max: 20000 }), str()) },
  ticks: {
    ...base.ticks,
    use: { ...base.ticks.use, gives: ["read", "run"] as const },
  },
  seed: {
    ...base.seed,
    input: { disabled: ["manage"] as ("read" | "manage")[] },
  },
});

export const accountSetup = setupContract(gmail);
export { gmail as integration, Gmail as Tools };
