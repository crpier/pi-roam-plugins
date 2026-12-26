import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, DescriptionIcon } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { jellyfin, Jellyfin, switches } from "./contract.ts";
const words = jellyfin.messages({
  en: {
    title: "Jellyfin",
    note: "Owner-only sessions (Private is not required). Inherits the nearest switch; override here to opt out. Requested Jellyfin results can reach the model and conversation history. The trusted Pi shell can access projections independently.",
    hidden: "No Jellyfin here or below.",
    analyze: "Read Jellyfin data on request",
  },
});
export default defineFacet((_host, self) => {
  self.contribute(Translations, words.translations);
  switchesPage(self, Jellyfin, {
    makeRow: CheckRow,
    icon: DescriptionIcon,
    switches,
    title: words.message("title"),
    note: words.message("note"),
    hiddenLine: words.message("hidden"),
    labels: { analyze: { label: words.message("analyze") } },
  });
});
