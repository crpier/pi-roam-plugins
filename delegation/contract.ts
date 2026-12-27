import { admin, bool, int, method, obj, opt, viewer } from "@earendil-works/pi-roam/v1";
import { AgentTools } from "@earendil-works/pi-roam/v1/harness";
import { delegationPlugin as plugin } from "./plugin.ts";
export const messages = plugin.messages({
	en: {
		title: "Recursive delegation",
		read: "See delegation limits",
		edit: "Set delegation limits",
		use: "Delegate to nested agents",
		hidden: "No recursive delegation here",
		note: "Turn off the native Subagents tools at this place before enabling this replacement. Existing jobs will finish if you turn it off.",
		enabled: "Allow recursive delegation",
		depth: "Maximum depth (main is zero)",
	},
});
export const Depth = int({ min: 1, max: 8 });
export const Options = obj({ enabled: opt(bool()), maxDepth: opt(Depth) });
export const Config = obj({ enabled: bool(), maxDepth: Depth });
export const defaults = { enabled: false, maxDepth: 2 };
export const DelegationKind = plugin.thing("policy", {
	implements: AgentTools,
	version: 1,
	override: true,
	make: { atLeast: admin },
	placeAtLeast: admin,
	state: { config: Config },
	methods: { configure: method(Options, Config) },
	ticks: {
		read: { label: messages.message("read"), gives: ["config"], atLeast: viewer },
		use: { label: messages.message("use"), for: "agents", gives: ["read"], atLeast: viewer },
		edit: { label: messages.message("edit"), for: "people", gives: ["read", "configure"], atLeast: admin },
	},
	input: Options,
	seed: { name: "Recursive delegation", input: {} },
});
