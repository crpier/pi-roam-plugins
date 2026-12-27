import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { Config, DelegationKind, defaults } from "./contract.ts";
import { delegationPlugin } from "./plugin.ts";

const Settings = delegationPlugin.thingValue(DelegationKind, "settings", {
	version: 1,
	schema: Config,
	empty: defaults,
});
export default defineFacet((host) => {
	thingServer(host, DelegationKind, {
		values: [Settings],
		making: async ({ thing, input }, ctx) => {
			await Settings.start(thing, { ...defaults, ...input }, ctx);
		},
		implement: ({ thing, self }) => {
			const store = Settings.at(self, thing);
			return {
				config: () => store.value,
				configure: async (patch, ctx) => {
					let updated = defaults;
					await store.update((current) => {
						updated = { ...current, ...patch };
						return updated;
					}, ctx);
					return updated;
				},
			};
		},
	});
});
