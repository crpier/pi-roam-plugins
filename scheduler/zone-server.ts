import { type FacetHost, forbidden, invalid, method, obj, type PiRoamPrincipal, str } from "@earendil-works/pi-roam/v1";
import { schedulerPlugin } from "./plugin.ts";
import { BrowserZone } from "./zone-contract.ts";

export const ZoneRows = schedulerPlugin.table("browser-zones", {
	version: 1,
	columns: { person: str(), zone: str() },
	key: ["person"],
});

export const ZoneStore = schedulerPlugin.local("zone-store", {
	version: 1,
	params: {},
	members: {
		read: method(obj({ person: str() }), str()),
		save: method(obj({ person: str(), zone: str() })),
	},
});

export function installZones(host: FacetHost<PiRoamPrincipal>) {
	host.serve(ZoneStore, (_params, self) => {
		const zones = self.table(ZoneRows);
		return {
			read: ({ person }, ctx) => self.tx(async (tx) =>
				(await tx.get(zones, { person }))?.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone, ctx),
			save: ({ person, zone }, ctx) => self.tx(async (tx) => {
				if ((await tx.get(zones, { person }))?.zone !== zone) tx.put(zones, { person, zone });
				return null;
			}, ctx),
		};
	});
	host.serve(BrowserZone, (_params, principal, self) => {
		if (principal.kind !== "person") throw forbidden("Only signed-in people can report their browser timezone.");
		const person = principal.person;
		const store = self.get(ZoneStore, {});
		return {
			report: ({ zone }, ctx) => {
				try {
					new Intl.DateTimeFormat("en", { timeZone: zone });
				} catch {
					throw invalid("args", "Invalid browser timezone.");
				}
				return store.save({ person, zone }, ctx);
			},
		};
	});
}
