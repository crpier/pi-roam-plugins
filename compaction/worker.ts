import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { HarnessPlugins, HarnessSettings, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { compactionExtension } from "./compaction.ts";
import { compactionPlugin } from "./plugin.ts";

export default defineFacet((host) => {
	contribute(host, compactionPlugin.id("worker"), (self) => {
		const harness = self.registry(SessionHarness);
		const settings = self.registry(HarnessSettings);
		self.contribute(HarnessPlugins, [
			compactionExtension({
				harness: () => (harness.value?.closing === false ? harness.value.durable : undefined),
				stream: () => settings.value.stream,
				log: (event) => console.error(JSON.stringify(event)),
			}),
		]);
	});
});
