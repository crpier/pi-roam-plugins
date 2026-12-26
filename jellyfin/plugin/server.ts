import { defineFacet } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { jellyfin, Jellyfin, switches } from "./contract.ts";
const value = jellyfin.thingValue(
  Jellyfin,
  "switches",
  switchesValue(switches),
);
export default defineFacet((host) => {
  serveToolSwitches(host, Jellyfin, switches, value);
});
