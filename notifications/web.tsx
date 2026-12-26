import { Button } from "@earendil-works/elanor-react";
import { bool, defineFacet, int, obj, oneOf, PI_WORKSPACE, Translations } from "@earendil-works/pi-roam/v1";
import { Recent } from "./contract.ts";
import { app } from "./plugin.ts";
import {
  ChatBubbleIcon, pageHold, plugin as browser, RowList, RowNote, SwitchRow,
  useMe, usePageSlot, useSelection, ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { useEffect, useRef, useState } from "react";
import { Answers, clack, keyboard, shouldPlay, type Mode } from "./clack.ts";

const messages = app.messages({ en: { section: "Notifications" } });
const screen = { workspace: PI_WORKSPACE, screen: app.id("answers") };
const Preferences = browser("crpier.notifications").pageSlot<{
  enabled: boolean; volume: number; mode: Mode;
}>("sounds", {
  initial: { enabled: true, volume: 35, mode: "always" },
  stored: { version: 1, schema: obj({
    enabled: bool(), volume: int({ min: 0, max: 100 }),
    mode: oneOf("always", "background", "unfocused"),
  }) },
});

function Settings() {
  const [prefs, set] = usePageSlot(Preferences);
  const [failed, fail] = useState(false);
  async function preview() {
    try {
      const ctx = new AudioContext();
      try {
        await ctx.resume();
        clack(ctx, prefs.volume / 100);
        fail(false);
        await new Promise(resolve => setTimeout(resolve, 350));
      } finally { await ctx.close(); }
    } catch { fail(true); }
  }
  return <RowList>
    <SwitchRow label="Completion sounds" checked={prefs.enabled}
      onChange={enabled => set({ ...prefs, enabled })} />
    <ValueRow label="Keyboard clack" control={<Button onClick={() => void preview()}>Preview</Button>} />
    {failed && <RowNote>Audio could not start. Check sound permissions for this site.</RowNote>}
    <ValueRow label={`Volume · ${prefs.volume}%`} control={
      <input aria-label="Volume" type="range" min={0} max={100} value={prefs.volume}
        onChange={e => set({ ...prefs, volume: e.currentTarget.valueAsNumber })} />
    } />
    <ValueRow label="Play when" control={
      <select aria-label="Play when" value={prefs.mode}
        onChange={e => set({ ...prefs, mode: e.currentTarget.value as Mode })}>
        <option value="always">Always</option>
        <option value="background">Roam in background</option>
        <option value="unfocused">Session not focused</option>
      </select>
    } />
    <RowNote>Keep Roam open and click or press a key once to enable audio on this device.</RowNote>
  </RowList>;
}

function Watch({ person }: { person: string }) {
  const list = useSelection(Recent, screen);
  const route = useRoute();
  const selected = route.kind === "target" && route.target.kind === "workspace"
    ? route.target.workspace : undefined;
  const [prefs] = usePageSlot(Preferences);
  const [answers] = useState(() => new Answers());
  const sound = useRef<ReturnType<typeof keyboard> | undefined>(undefined);
  useEffect(() => {
    sound.current = keyboard(person);
    return () => sound.current?.close();
  }, [person]);
  useEffect(() => {
    if (list.kind !== "ready") return;
    const background = document.hidden || !document.hasFocus();
    for (const { row, summary } of list.rows) {
      const { answeredAt, run } = summary ?? {};
      if (typeof answeredAt !== "number" || typeof run !== "string") continue;
      if (!answers.observe(row, answeredAt, run)) continue;
      if (prefs.enabled && prefs.volume && shouldPlay(prefs.mode, background, selected === row)) {
        sound.current?.play(row, answeredAt, prefs.volume / 100);
      }
    }
  }, [list, answers, prefs, selected]);
  return null;
}

function Listener() {
  const me = useMe();
  return me?.kind === "person" && me.owner ? <Watch key={me.person} person={me.person} /> : null;
}

export default defineFacet((_host, self) => {
  self.contribute(Translations, messages.translations);
  pageHold(self, Listener);
  preferenceSection(self, { name: "notifications", title: messages.message("section"), icon: ChatBubbleIcon, component: Settings });
});
