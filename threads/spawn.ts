import {
	bool,
	described,
	method,
	obj,
	opt,
	PersonId,
	Server,
	SessionId,
	str,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { threadsPlugin } from "./plugin.ts";

const fields = {
	title: str({ min: 1, max: 200 }),
	task: opt(described(str({ min: 1, max: 32000 }), "Self-contained initial task. Omit for an empty thread.")),
	workspace: opt(
		described(
			str({ min: 1, max: 128 }),
			"current (default), global, or a specific project workspace ID requested by the person.",
		),
	),
};
export const SpawnArgs = obj(fields);
export const Created = obj({ session: SessionId, workspace: WorkspaceId, private: bool(), warning: opt(str()) });
export const ThreadCreation = threadsPlugin.remote("thread-creation", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ source: SessionId }),
	methods: { create: method(obj({ ...fields, person: PersonId }), Created) },
});
