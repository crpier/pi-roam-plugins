import { useLayoutEffect, useRef } from "react";
import { createPortal } from "@earendil-works/pi-roam/v1/web";
import type { LookProps } from "@earendil-works/pi-roam/v1/web/mentions";
import type { Excerpt } from "./handoff.ts";
import styles from "./voice.module.css";
export function VoiceLook({ subject, ended }: LookProps<Excerpt>) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return createPortal(
    <dialog
      className={styles.excerpt}
      ref={ref}
      aria-label="Voice context"
      onCancel={() => ended("closed")}
    >
      <header>
        <strong>Voice context</strong>
        <button type="button" onClick={() => ended("closed")}>
          Close
        </button>
      </header>
      <small>Excerpts from the call. Captions may contain errors.</small>
      {subject.lines.map(({ speaker, text }, i) => (
        <p key={i}>
          <b>{speaker}</b> {text}
        </p>
      ))}
    </dialog>,
    document.body,
  );
}
