import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { Setup } from "./setup.tsx";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, DescriptionIcon } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { calendar, Calendar, switches } from "./contract.ts";
const words = calendar.messages({
  en: {
    title: "Google Calendar",
    note: "Owner-only sessions. Read Calendar and manage personal events on request. Results can reach the selected model and persist in history.",
    hidden: "No Google Calendar here or below.",
    read: "Use Calendar",
  },
});
export default defineFacet((_host, self) => {
  preferenceSection(self, {
    name: "raccoon-calendar",
    title: words.message("title"),
    icon: DescriptionIcon,
    component: Setup,
  });
  self.contribute(Translations, words.translations);
  switchesPage(self, Calendar, {
    makeRow: CheckRow,
    icon: DescriptionIcon,
    switches,
    title: words.message("title"),
    note: words.message("note"),
    hiddenLine: words.message("hidden"),
    labels: { read: { label: words.message("read") } },
  });
});
