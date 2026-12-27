import { useLayoutEffect, useEffect, useRef, useState } from "react";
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
import {
  deviceDefaults,
  selectDevices,
  testInput,
  type DevicePreferences,
} from "./devices.ts";
const web = plugin("crpier.voice");
export const Tuning = web.pageSlot<{
  sensitivity: "low" | "normal" | "high";
  pause: "short" | "normal" | "long";
  retry: boolean;
}>("voice-tuning", {
  initial: { sensitivity: "normal", pause: "normal", retry: true },
  stored: {
    version: 1,
    schema: obj({
      sensitivity: oneOf("low", "normal", "high"),
      pause: oneOf("short", "normal", "long"),
      retry: bool(),
    }),
  },
});
const Devices = web.pageSlot<DevicePreferences>("audio-devices", {
  initial: deviceDefaults,
  stored: {
    version: 1,
    schema: obj({
      microphone: str({ max: 512 }),
      speaker: str({ max: 512 }),
      echoCancellation: bool(),
      noiseSuppression: bool(),
      autoGainControl: bool(),
    }),
  },
});
export function useVoiceDevices() {
  const [prefs, set] = usePageSlot(Devices);
  useLayoutEffect(() => selectDevices(prefs), [prefs]);
  return [prefs, set] as const;
}
export const messages = voice.messages({
  en: { section: "Voice", context: "Voice context" },
});
export const SaveCalls = web.pageSlot<boolean>("save-calls", {
  initial: true,
  stored: { version: 1, schema: bool() },
});
export const ShareSpeech = web.pageSlot<boolean>("share-speech", {
  initial: false,
  stored: { version: 1, schema: bool() },
});
export const SyncChat = web.pageSlot<boolean>("sync-chat", {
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
  const [share, setShare] = usePageSlot(ShareSpeech);
  const [syncChat, setSyncChat] = usePageSlot(SyncChat);
  const [saveCalls, setSaveCalls] = usePageSlot(SaveCalls);
  const [trace] = usePageSlot(LastTrace);
  const [prefs, set] = usePageSlot(Preferences);
  const [tuning, tune] = usePageSlot(Tuning);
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
    } else setError("Key update failed. Check the key format and Pi’s vault.");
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
        {prefs.engine === "realtime" && (
          <>
            <ValueRow
              label="Speech sensitivity"
              control={
                <select
                  aria-label="Speech sensitivity"
                  value={tuning.sensitivity}
                  onChange={(e) =>
                    tune({
                      ...tuning,
                      sensitivity: e.target.value as typeof tuning.sensitivity,
                    })
                  }
                >
                  <option value="low">Low · noisy room</option>
                  <option value="normal">Normal</option>
                  <option value="high">High · quiet voice</option>
                </select>
              }
            />
            <ValueRow
              label="Pause before replying"
              control={
                <select
                  aria-label="Pause before replying"
                  value={tuning.pause}
                  onChange={(e) =>
                    tune({
                      ...tuning,
                      pause: e.target.value as typeof tuning.pause,
                    })
                  }
                >
                  <option value="short">Short · 350 ms</option>
                  <option value="normal">Normal · 500 ms</option>
                  <option value="long">Long · 900 ms</option>
                </select>
              }
            />
            <RowNote>
              Higher sensitivity makes it easier to interrupt Pi, but may pick
              up background noise.
            </RowNote>
          </>
        )}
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
          send audio, this session’s title and up to eight recent messages to
          OpenAI at startup and reconnection. You can ask for more from this
          conversation. API charges apply. Leaving the session ends the call.
        </RowNote>
        <SwitchRow
          label="Update Voice when chat changes"
          checked={syncChat}
          onChange={setSyncChat}
        />
        <RowNote>
          During a call, new messages refresh OpenAI’s recent chat context
          without asking for a reply.
        </RowNote>
        <SwitchRow
          label="Attach captions to voice requests"
          checked={share}
          onChange={setShare}
        />
        <RowNote>
          With transcript saving on, include up to six recent lines from both
          speakers. They stay in chat even if you delete the call. Turn off
          hands-free sending below to review first.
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
          label="Reconnect after network failure"
          checked={tuning.retry}
          onChange={(retry) => tune({ ...tuning, retry })}
        />
        <RowNote>
          If the original connection cannot recover, try one new OpenAI session.
          API charges apply and spoken context may reset.
        </RowNote>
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
      <AudioSettings />
      <CallHistory />
    </div>
  );
}
function AudioSettings() {
  const [prefs, set] = useVoiceDevices();
  const [devices, list] = useState<MediaDeviceInfo[]>([]);
  const [error, warn] = useState("");
  const [testing, status] = useState<"off" | "waiting" | "active">("off");
  const current = useRef<AbortController | null>(null);
  const gauge = useRef<HTMLMeterElement>(null);
  const media = navigator.mediaDevices;
  const canRoute = typeof HTMLMediaElement.prototype.setSinkId === "function";
  useEffect(() => {
    if (!media?.enumerateDevices) return;
    let revision = 0;
    async function refresh() {
      const request = ++revision;
      try {
        const items = await media.enumerateDevices();
        if (request === revision)
          list(
            items.filter(
              (item) => item.deviceId && item.deviceId !== "default",
            ),
          );
      } catch {
        if (request === revision) list([]);
      }
    }
    void refresh();
    media.addEventListener?.("devicechange", refresh);
    return () => {
      revision++;
      media.removeEventListener?.("devicechange", refresh);
    };
  }, [media, testing]);
  useEffect(() => () => current.current?.abort(), []);
  function stop() {
    current.current?.abort();
    current.current = null;
    status("off");
  }
  function start() {
    const controller = new AbortController();
    current.current = controller;
    warn("");
    status("waiting");
    const timeout = setTimeout(stop, 15000);
    controller.signal.addEventListener("abort", () => clearTimeout(timeout), {
      once: true,
    });
    void testInput(
      controller.signal,
      () => status("active"),
      (value) => {
        if (gauge.current) gauge.current.value = value;
      },
    ).catch(() => {
      if (controller.signal.aborted) return;
      stop();
      warn("Mic test failed. Check permissions or switch inputs.");
    });
  }
  function picker(key: "microphone" | "speaker", label: string) {
    const options = devices.filter(
      (item) =>
        item.kind === (key === "microphone" ? "audioinput" : "audiooutput"),
    );
    return (
      <ValueRow
        label={label}
        control={
          <select
            aria-label={label}
            value={prefs[key]}
            onChange={(event) => {
              stop();
              set({ ...prefs, [key]: event.target.value });
            }}
          >
            <option value="">System default</option>
            {prefs[key] &&
              !options.some((item) => item.deviceId === prefs[key]) && (
                <option disabled value={prefs[key]}>
                  Saved device unavailable
                </option>
              )}
            {options.map((item, index) => (
              <option value={item.deviceId} key={item.deviceId}>
                {item.label || `${label} ${index + 1}`}
              </option>
            ))}
          </select>
        }
      />
    );
  }
  return (
    <RowList>
      {picker("microphone", "Microphone")}
      {canRoute || prefs.speaker ? (
        picker("speaker", "Speaker")
      ) : (
        <RowNote>
          Speaker selection follows your system settings in this browser.
        </RowNote>
      )}
      {(
        [
          ["echoCancellation", "Echo cancellation"],
          ["noiseSuppression", "Noise suppression"],
          ["autoGainControl", "Automatic gain control"],
        ] as const
      ).map(([key, label]) => (
        <SwitchRow
          key={key}
          label={label}
          checked={prefs[key]}
          onChange={(enabled) => {
            stop();
            set({ ...prefs, [key]: enabled });
          }}
        />
      ))}
      <ValueRow
        label="Input level"
        control={
          <div className={styles.testInput}>
            {testing === "active" && (
              <meter
                aria-label="Microphone level"
                ref={gauge}
                min={0}
                max={1}
              />
            )}
            <Button
              disabled={!media?.getUserMedia}
              onClick={testing === "off" ? start : stop}
            >
              {testing === "off"
                ? "Test mic"
                : testing === "waiting"
                  ? "Cancel"
                  : "Stop test"}
            </Button>
          </div>
        }
      />
      {error && <RowNote>{error}</RowNote>}
      <RowNote>
        Test locally for up to 15 seconds to reveal available devices. No
        recording or upload. Audio settings apply to the next call where
        supported.
      </RowNote>
    </RowList>
  );
}
