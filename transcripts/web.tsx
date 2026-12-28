import { Overview } from "./overview.tsx";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { requestForm } from "@earendil-works/pi-roam/v1/web";
import { Consent } from "./approval.ts";
import { ApprovalForm } from "./approval-form.tsx";
import { Setup } from "./setup.tsx";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, DescriptionIcon } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { transcripts, Transcripts, switches } from "./contract.ts";
const words = transcripts.messages({
  en: {
    review: "Review Supadata request",
    title: "Video Transcripts",
    note: "Owner-only sessions. Public video links go to Supadata. Auto mode may use paid AI transcription. Transcripts persist on this Pi and selected text may reach the model.",
    hidden: "No Video Transcripts here or below.",
    read: "Read public video transcripts",
  },
});
export default defineFacet((_host, self) => {
  requestForm(self, Consent, ApprovalForm, {
    title: words.message("review"),
    icon: DescriptionIcon,
  });
  preferenceSection(self, {
    name: "raccoon-transcripts",
    title: words.message("title"),
    icon: DescriptionIcon,
    component: Object.assign(Setup, { Overview }),
  });
  self.contribute(Translations, words.translations);
  switchesPage(self, Transcripts, {
    makeRow: CheckRow,
    icon: DescriptionIcon,
    switches,
    title: words.message("title"),
    note: words.message("note"),
    hiddenLine: words.message("hidden"),
    labels: { read: { label: words.message("read") } },
  });
});
