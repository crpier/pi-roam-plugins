import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, DescriptionIcon } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { browser, Browser, switches } from "./contract.ts";
const words = browser.messages({
  en: {
    title: "Signed-in Browser",
    note: "Owner-only sessions. Read X, YouTube, eMAG, epantofi and Freshful on request. Cart edits are enabled on the three stores, never checkout. Results may reach your model and remain in conversation history.",
    hidden: "No Signed-in Browser here or below.",
    read: "Browse and manage carts",
  },
});
export default defineFacet((_host, self) => {
  self.contribute(Translations, words.translations);
  switchesPage(self, Browser, {
    makeRow: CheckRow,
    icon: DescriptionIcon,
    switches,
    title: words.message("title"),
    note: words.message("note"),
    hiddenLine: words.message("hidden"),
    labels: { read: { label: words.message("read") } },
  });
});
