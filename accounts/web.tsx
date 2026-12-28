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
        Enable Gmail, Video Transcripts or Google Calendar to manage a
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
    <div style={{ display: "grid", gap: 12, padding: 16 }}>
      <RowNote>
        Choose an installed service to check its connection or change access.
        Each plugin keeps its own credentials.
      </RowNote>
      {entries.map(({ name, title, auth }) => (
        <button
          key={name}
          onClick={() => onPiece([name], "replace")}
          style={{
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "space-between",
            gap: 8,
            padding: 14,
          }}
        >
          <strong>{title}</strong>
          <span>{auth} →</span>
        </button>
      ))}
    </div>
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
