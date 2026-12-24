import { calendar } from "./plugin.ts";
export { calendar };
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
export const switches = ["read"] as const;
const base = toolSwitches(switches, "Google Calendar");
export const Calendar = calendar.thing("tools", {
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
export const accountSetup = calendar.remote("setup", {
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
export { calendar as integration, Calendar as Tools };
