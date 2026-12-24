import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { Setup } from "./setup.tsx";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, DescriptionIcon } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { transcripts, Transcripts, switches } from "./contract.ts";
const words = transcripts.messages({
  en: {
    title: "Video Transcripts",
    note: "Owner-only sessions. Public video links go to Supadata. Auto mode may use paid AI transcription. Transcripts persist on this Pi and selected text may reach the model.",
    hidden: "No Video Transcripts here or below.",
    read: "Read public video transcripts",
  },
});
export default defineFacet((_host, self) => {
  preferenceSection(self, {
    name: "raccoon-transcripts",
    title: words.message("title"),
    icon: DescriptionIcon,
    component: Setup,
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
