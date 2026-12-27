import { attachment, type Excerpt } from "./handoff.ts";
import { Wave } from "./wave.tsx";
import { useSyncExternalStore, useLayoutEffect } from "react";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import styles from "./voice.module.css";
// Page lifetime, independent of mounted composers. Direct dispatch preserves browser user activation.
type Actions = {
  session: string | undefined;
  press: (where: ComposerButtonProps["where"]) => void;
  settings: () => void;
  details: () => void;
};
type State = "off" | "connecting" | "live" | "muted";
let actions: Actions | undefined;
let state: { phase: State; session: string } | undefined;
const listeners = new Set<() => void>();
function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}
function publish(next: State | undefined) {
  const session = actions?.session;
  if (state?.phase === next && state?.session === session) return;
  state = next && session ? { phase: next, session } : undefined;
  for (const listener of listeners) listener();
}
export function bind(next: Actions, phase: State) {
  actions = next;
  publish(phase);
}
export function unbind() {
  actions = undefined;
  publish(undefined);
}
let mounted = 0;
const presence = new Set<() => void>();
function subscribePresence(listener: () => void) {
  presence.add(listener);
  return () => {
    presence.delete(listener);
  };
}
export function useHasComposer() {
  return useSyncExternalStore(subscribePresence, () => mounted > 0);
}
const composers = new Set<ComposerButtonProps>();
export function insertDraft(subject: Excerpt) {
  const target = [...composers].find(
    ({ where }) =>
      where.session === subject.session &&
      where.conversation === subject.conversation,
  );
  if (!target) return false;
  target.insert([{ ...attachment(subject), id: crypto.randomUUID() }]);
  target.focus();
  return true;
}
export function VoiceButton(props: ComposerButtonProps) {
  const { where } = props;
  useLayoutEffect(() => {
    composers.add(props);
    return () => {
      composers.delete(props);
    };
  }, [props]);
  const scoped = useSyncExternalStore(subscribe, () => state);
  const phase =
    where.conversation && where.session && scoped?.session === where.session
      ? scoped.phase
      : undefined;
  const visible = !!phase;
  useLayoutEffect(() => {
    if (!visible) return;
    mounted++;
    for (const f of presence) f();
    return () => {
      mounted--;
      for (const f of presence) f();
    };
  }, [visible]);
  if (!phase) return null;
  const active = phase !== "off";
  const label = active
    ? phase === "connecting"
      ? "Cancel voice connection"
      : "End voice call"
    : "Start voice call";
  return (
    <>
      {active && (
        <Wave muted={phase === "muted"} open={() => actions?.details()} />
      )}
      <button
        type="button"
        className={styles.mic}
        data-phase={phase}
        title={label + " · Right-click for voice settings"}
        aria-label={label}
        onClick={() => actions?.press(where)}
        onContextMenu={(e) => {
          e.preventDefault();
          actions?.settings();
        }}
      >
        <svg
          width="19"
          height="19"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.3"
          strokeLinecap="round"
          aria-hidden="true"
        >
          {active ? (
            <rect
              x="6"
              y="6"
              width="12"
              height="12"
              rx="2"
              stroke="none"
              fill="currentColor"
            />
          ) : (
            <path d="M3 10v4m4.5-8v12M12 3v18m4.5-14v10M21 10v4" />
          )}
        </svg>
      </button>
    </>
  );
}
