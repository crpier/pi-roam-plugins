import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { Components, componentOf } from "@earendil-works/pi-roam/v1/web";
import { SubagentsBar } from "@earendil-works/pi-roam/v1/web/subagents";
import { messages } from "./messages.ts";
import { SubagentsBarView } from "./subagents-bar.tsx";
export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	self.contribute(Components, [componentOf(SubagentsBar, SubagentsBarView, { replaces: true })]);
});
