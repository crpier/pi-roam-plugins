import { bool, int, method, obj, Server, SessionId, str } from "@earendil-works/pi-roam/v1";
import { schedulerPlugin } from "./plugin.ts";

export const Invocation = obj({ person: str(), op: str(), args: str() });
export const Scheduler = schedulerPlugin.remote("scheduler", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	methods: { arm: method(obj({ answer: int() }), bool()), invoke: method(Invocation, str()) },
});
