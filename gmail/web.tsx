import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { Setup } from "./setup.tsx";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, DescriptionIcon } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { gmail, Gmail, switches } from "./contract.ts";
const words = gmail.messages({
  en: {
    title: "Gmail",
    note: "Owner-only sessions. Search, archive, label and draft emails on request. Results may reach the model and stay in history.",
    hidden: "No Gmail here or below.",
    read: "Use Gmail",
  },
});
export default defineFacet((_host, self) => {
  preferenceSection(self, {
    name: "raccoon-gmail",
    title: words.message("title"),
    icon: DescriptionIcon,
    component: Setup,
  });
  self.contribute(Translations, words.translations);
  switchesPage(self, Gmail, {
    makeRow: CheckRow,
    icon: DescriptionIcon,
    switches,
    title: words.message("title"),
    note: words.message("note"),
    hiddenLine: words.message("hidden"),
    labels: { read: { label: words.message("read") } },
  });
});
