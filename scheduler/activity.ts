import { lit, method, obj, Session, SessionId, str, union } from "@earendil-works/pi-roam/v1";
import { schedulerPlugin } from "./plugin.ts";

/** Read only by the server, for one occurrence. Unrelated work must not hold back the next delivery. */
export const Activity = schedulerPlugin.remote("activity", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: { status: method(obj({ requestId: str() }), union([lit("queued"), lit("running"), lit("done")])) },
});
