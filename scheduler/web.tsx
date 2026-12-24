import { defineFacet } from "@earendil-works/pi-roam/v1";
import { pageHold, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useEffect } from "react";
import { BrowserZone } from "./zone-contract.ts";

const NO_READ = [] as const;

// No controls. Refresh on focus (travel, device switch) and on reconnection.
function ZoneReporter() {
	const hold = useHeld(BrowserZone, {}, NO_READ);
	const target = hold.kind === "ready" ? hold.held.plain : undefined;
	const { run } = useAction(target);
	useEffect(() => {
		if (!target) return;
		function report() {
			if (document.hidden || !target) return;
			const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
			if (zone) void run((ctx) => target.report({ zone }, ctx));
		}
		report();
		window.addEventListener("focus", report);
		document.addEventListener("visibilitychange", report);
		return () => {
			window.removeEventListener("focus", report);
			document.removeEventListener("visibilitychange", report);
		};
	}, [target, run]);
	return null;
}

export default defineFacet((_host, self) => {
	pageHold(self, ZoneReporter);
});
