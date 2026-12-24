import { useEffect, useRef, useState } from "react";
import { Button } from "@earendil-works/elanor-react";
import { bool, obj, oneOf, str } from "@earendil-works/pi-roam/v1";
import {
  plugin,
  RowList,
  RowNote,
  SwitchRow,
  ValueRow,
  useHeld,
  useAction,
  useMe,
  usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { MeModalRoute } from "@earendil-works/pi-roam/v1/web/chrome";
import { openModalRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { Broker } from "./contract.ts";
import type { Options } from "./openai.ts";
import { voice } from "./plugin.ts";
import styles from "./voice.module.css";
import { CallHistory } from "./history-view.tsx";
const web = plugin("crpier.voice");
export const messages = voice.messages({ en: { section: "Voice" } });
export const SaveCalls = web.pageSlot<boolean>("save-calls", {
  initial: true,
  stored: { version: 1, schema: bool() },
});
export const LastTrace = web.pageSlot<string>("last-trace", { initial: "" });
export const KeyReady = web.pageSlot<boolean>("key-ready", { initial: false });
export const Preferences = web.pageSlot<
  Options & { handsFree: boolean; updates: boolean }
>("preferences", {
  initial: {
    engine: "live",
    voice: "marin",
    model: "gpt-6-luna",
    handsFree: true,
    updates: true,
  },
  stored: {
    version: 1,
    schema: obj({
      engine: oneOf("live", "realtime"),
      voice: oneOf("marin", "cedar"),
      model: str({ max: 90 }),
      handsFree: bool(),
      updates: bool(),
    }),
  },
});
export function openVoiceSettings() {
  openModalRoute(MeModalRoute, ["voice"]);
}
export function VoiceIcon() {
  return (
    <svg
      aria-hidden="true"
      width="19"
      height="19"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
    >
      <path d="M3 10v4m4.5-8v12M12 3v18m4.5-14v10M21 10v4" />
    </svg>
  );
}
export function VoiceSettings() {
  const me = useMe();
  return me?.kind === "person" && me.owner ? (
    <OwnerSettings />
  ) : (
    <RowNote>Only a Pi owner can configure voice.</RowNote>
  );
}
function OwnerSettings() {
  const hold = useHeld(Broker, {}, [] as const),
    held = hold.kind === "ready" ? hold.held : undefined;
  const api = held?.plain;
  const { run, overlap, pending } = useAction(held);
  const [configured, configure] = usePageSlot(KeyReady);
  const [saveCalls, setSaveCalls] = usePageSlot(SaveCalls);
  const [trace] = usePageSlot(LastTrace);
  const [prefs, set] = usePageSlot(Preferences);
  const [error, setError] = useState("");
  const key = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!api) return;
    let live = true;
    void overlap((ctx) => api.configured({}, ctx)).then((r) => {
      if (live && r.kind === "done") configure(r.value);
    });
    return () => {
      live = false;
    };
  }, [api, overlap, configure]);
  async function save(value: string) {
    if (!api) return;
    const r = await run((ctx) => api.configure({ key: value }, ctx));
    if (r.kind === "done" && r.value) {
      configure(!!value);
      setError("");
      if (key.current) key.current.value = "";
    } else
      setError(
        "Could not update your key. Check the key format and Pi’s vault, then retry.",
      );
  }
  return (
    <div className={styles.preferences}>
      <RowList>
        <ValueRow
          label="Voice model"
          control={
            <select
              aria-label="Voice model"
              value={prefs.engine}
              onChange={(e) =>
                set({ ...prefs, engine: e.target.value as Options["engine"] })
              }
            >
              <option value="live">GPT-Live 1.1</option>
              <option value="realtime">GPT-Realtime 2.1</option>
            </select>
          }
        />
        {prefs.engine === "live" && (
          <ValueRow
            label="Delegator model"
            control={
              <input
                aria-label="Delegator model"
                maxLength={90}
                value={prefs.model}
                onChange={(e) => set({ ...prefs, model: e.target.value })}
                onBlur={() => {
                  if (!prefs.model.trim())
                    set({ ...prefs, model: "gpt-6-luna" });
                }}
              />
            }
          />
        )}
        <ValueRow
          label="Voice"
          control={
            <select
              aria-label="Voice"
              value={prefs.voice}
              onChange={(e) =>
                set({ ...prefs, voice: e.target.value as Options["voice"] })
              }
            >
              <option value="marin">Marin</option>
              <option value="cedar">Cedar</option>
            </select>
          }
        />
        <ValueRow
          label="OpenAI API key"
          control={
            configured ? (
              <Button disabled={pending} onClick={() => void save("")}>
                Forget key
              </Button>
            ) : (
              <form
                className={styles.key}
                onSubmit={(e) => {
                  e.preventDefault();
                  const value = key.current?.value.trim();
                  if (value) void save(value);
                }}
              >
                <input
                  ref={key}
                  type="password"
                  autoComplete="off"
                  placeholder="sk-…"
                  aria-label="OpenAI API key"
                  required
                />
                <button type="submit" disabled={!api || pending}>
                  Save key
                </button>
              </form>
            )
          }
        />
        {error && <RowNote>{error}</RowNote>}
        <RowNote>
          {configured ? "Key set. " : ""}Pi encrypts your key in its server
          vault and keeps it across restarts. Use Forget key to remove it. Calls
          send audio and requested thread data to OpenAI and use your API
          balance.
        </RowNote>
        <SwitchRow
          label="Send without reviewing messages"
          checked={prefs.handsFree}
          onChange={(handsFree) => set({ ...prefs, handsFree })}
        />
        <SwitchRow
          label="Announce agent replies"
          checked={prefs.updates}
          onChange={(updates) => set({ ...prefs, updates })}
        />
        <SwitchRow
          label="Save call transcripts"
          checked={saveCalls}
          onChange={setSaveCalls}
        />
        <RowNote>
          Applies to new calls on this device. Captions and request links are
          saved on this Pi until deleted. No audio. Speech recognition can make
          mistakes.
        </RowNote>
        {trace && <ValueRow label="Last local trace" value={trace} />}
        <RowNote>
          Model, voice and send settings apply to the next call. The last 20
          call traces stay on the Pi server without audio, captions or message
          text.
        </RowNote>
      </RowList>
      <CallHistory />
    </div>
  );
}
