import { defineFacet } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { browser, Browser, switches } from "./contract.ts";
const value = browser.thingValue(Browser, "switches", switchesValue(switches));
export default defineFacet((host) => {
  serveToolSwitches(host, Browser, switches, value);
});
