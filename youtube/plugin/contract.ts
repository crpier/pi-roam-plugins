import { method, obj, str, Server } from "@earendil-works/pi-roam/v1";
import { youtube } from "./plugin.ts";
export { youtube };
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
export const switches = ["analyze"] as const;
const base = toolSwitches(switches, "YouTube");
export const YouTube = youtube.thing("tools", {
  ...base,
  version: 2,
  methods: { ...base.methods, run: method(str({ max: 4096 }), str()) },
  ticks: {
    ...base.ticks,
    use: { ...base.ticks.use, gives: ["read", "run"] as const },
  },
  seed: {
    ...base.seed,
    input: { disabled: ["manage"] as ("analyze" | "manage")[] },
  },
});

export const setup = youtube.remote("setup", {
  version: 2,
  params: {},
  hostAddress: () => Server(),
  admission: obj({}),
  state: {},
  methods: {
    overlap: method(obj({}), str()),
    status: method(obj({}), str()),
    activity: method(obj({}), str()),
    access: method(
      obj({
        feed: str({ max: 16 }),
        mode: str({ max: 8 }),
        revision: str({ max: 64 }),
      }),
      str(),
    ),
  },
});
