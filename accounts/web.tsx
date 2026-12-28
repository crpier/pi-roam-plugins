import { Summary } from "./summary.tsx";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
  DescriptionIcon,
  RowNote,
  useMe,
  useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import {
  preferenceSection,
  PreferenceSections,
  type PreferenceSectionProps,
} from "@earendil-works/pi-roam/v1/web/preferences";
import { accounts } from "./plugin.ts";
import { installed } from "./catalog.ts";

const words = accounts.messages({ en: { title: "Accounts" } });
function Accounts({ piece, onPiece }: PreferenceSectionProps) {
  const me = useMe();
  const entries = installed(useRegistry(PreferenceSections) ?? []);
  if (me?.kind !== "person" || !me.owner)
    return <RowNote>Owner required.</RowNote>;
  if (!entries.length)
    return (
      <RowNote>
        Enable Gmail, YouTube, Video Transcripts or Google Calendar to manage a
        connection here.
      </RowNote>
    );
  const selected = entries.find((entry) => entry.name === piece[0]);
  if (selected) {
    const Panel = selected.section.component;
    return (
      <>
        <button onClick={() => onPiece([], "replace")}>← All accounts</button>
        <h3>{selected.title}</h3>
        <Panel
          key={selected.name}
          piece={[]}
          onPiece={() => onPiece([], "replace")}
        />
      </>
    );
  }
  return (
    <Summary
      key={me.person}
      entries={entries}
      select={(name) => onPiece([name], "replace")}
    />
  );
}
export default defineFacet((_host, self) => {
  self.contribute(Translations, words.translations);
  preferenceSection(self, {
    name: "crpier-accounts",
    title: words.message("title"),
    icon: DescriptionIcon,
    component: Accounts,
  });
});
