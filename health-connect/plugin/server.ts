import { defineFacet } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { health, Health, switches } from "./contract.ts";
const value = health.thingValue(Health, "switches", switchesValue(switches));
export default defineFacet((host) => {
  serveToolSwitches(host, Health, switches, value);
});
