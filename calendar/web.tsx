import { Overview } from "./overview.tsx";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { requestForm } from "@earendil-works/pi-roam/v1/web";
import { Consent } from "./approval.ts";
import { ApprovalForm } from "./approval-form.tsx";
import { Setup } from "./setup.tsx";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, DescriptionIcon } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { calendar, Calendar, switches } from "./contract.ts";
const words = calendar.messages({
  en: {
    review: "Review Calendar request",
    title: "Google Calendar",
    note: "Owner-only sessions. View calendars and manage personal events on request. Results may reach the model and stay in history.",
    hidden: "No Google Calendar here or below.",
    read: "Use Calendar",
  },
});
export default defineFacet((_host, self) => {
  requestForm(self, Consent, ApprovalForm, {
    title: words.message("review"),
    icon: DescriptionIcon,
  });
  preferenceSection(self, {
    name: "raccoon-calendar",
    title: words.message("title"),
    icon: DescriptionIcon,
    component: Object.assign(Setup, { Overview }),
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
