import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, DescriptionIcon } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { health, Health, switches } from "./contract.ts";
const words = health.messages({
  en: {
    title: "Health Connect",
    note: "Owner-only sessions (Private is not required). Inherits the nearest switch; override here to opt out. Requested health results can reach the model and conversation history. The trusted Pi shell can access projections independently.",
    hidden: "No Health Connect here or below.",
    analyze: "Read health data on request",
  },
});
export default defineFacet((_host, self) => {
  self.contribute(Translations, words.translations);
  switchesPage(self, Health, {
    makeRow: CheckRow,
    icon: DescriptionIcon,
    switches,
    title: words.message("title"),
    note: words.message("note"),
    hiddenLine: words.message("hidden"),
    labels: { analyze: { label: words.message("analyze") } },
  });
});
