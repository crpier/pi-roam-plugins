import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { Setup, Overview } from "./setup.tsx";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, DescriptionIcon } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { youtube, YouTube, switches } from "./contract.ts";
const words = youtube.messages({
  en: {
    title: "YouTube",
    note: "Owner-only sessions (Private is not required). Inherits the nearest switch; override here to opt out. Requested YouTube results can reach the model and conversation history. The trusted Pi shell can access projections independently.",
    hidden: "No YouTube here or below.",
    analyze: "Read YouTube data on request",
  },
});
export default defineFacet((_host, self) => {
  self.contribute(Translations, words.translations);
  preferenceSection(self, {
    name: "raccoon-youtube",
    title: words.message("title"),
    icon: DescriptionIcon,
    component: Object.assign(Setup, { Overview }),
  });
  switchesPage(self, YouTube, {
    makeRow: CheckRow,
    icon: DescriptionIcon,
    switches,
    title: words.message("title"),
    note: words.message("note"),
    hiddenLine: words.message("hidden"),
    labels: { analyze: { label: words.message("analyze") } },
  });
});
