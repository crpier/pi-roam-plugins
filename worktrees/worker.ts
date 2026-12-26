import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { instructions } from "./instructions.ts";
import { worktreesPlugin } from "./plugin.ts";

const policy = defineExtension({
	name: worktreesPlugin.id("policy"),
	sections: [{ key: "worktrees", render: () => instructions }],
});

export default defineFacet(host => {
	contribute(host, worktreesPlugin.id("instructions"), self => {
		self.contribute(HarnessPlugins, [policy]);
	});
});
