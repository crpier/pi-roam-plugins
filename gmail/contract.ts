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

import { method, obj, str, Server } from "@earendil-works/pi-roam/v1";
export const accountSetup = gmail.remote("setup", {
  version: 1,
  params: {},
  hostAddress: () => Server(),
  admission: obj({}),
  state: {},
  methods: {
    configure: method(
      obj({
        action: str({ max: 16 }),
        slot: str({ max: 16 }),
        value: str({ max: 16384 }),
      }),
      str(),
    ),
  },
});
export { gmail as integration, Gmail as Tools };
