import { bool, int, lit, method, obj, Session, SessionId, str, union } from "@earendil-works/pi-roam/v1";
import { schedulerPlugin } from "./plugin.ts";

/** Server-only calls into the destination session. */
export const Activity = schedulerPlugin.remote("activity", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		compact: method(obj({ answer: int() }), bool()),
		status: method(obj({ requestId: str() }), union([lit("queued"), lit("running"), lit("done")])),
	},
});
