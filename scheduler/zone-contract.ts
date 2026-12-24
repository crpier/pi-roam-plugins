import { method, obj, Server, str } from "@earendil-works/pi-roam/v1";
import { schedulerPlugin } from "./plugin.ts";

// No person parameter: only the authenticated browser's own zone can be set.
export const BrowserZone = schedulerPlugin.remote("browser-zone", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	methods: { report: method(obj({ zone: str({ min: 1, max: 128 }) })) },
});
