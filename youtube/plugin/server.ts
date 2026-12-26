import { defineFacet } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { youtube, YouTube, switches } from "./contract.ts";
const value = youtube.thingValue(YouTube, "switches", switchesValue(switches));
export default defineFacet((host) => {
  serveToolSwitches(host, YouTube, switches, value);
});
