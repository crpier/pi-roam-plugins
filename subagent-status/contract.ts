import { EpochMs, obj, Session, SessionId } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { statusPlugin } from "./plugin.ts";
export const AnswerTime = statusPlugin.remote("answer-time", {
	version: 1,
	params: { session: SessionId, conversation: ConversationKey },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: { at: EpochMs },
	ticks: { read: { gives: ["at"] } },
});
