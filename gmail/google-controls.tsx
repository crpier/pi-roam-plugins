// Generated from provider-sdk/google-controls.tsx by scripts/provider-sdk.mjs. Edit the source.
import { useRef, useState, type ReactNode } from "react";
import { Button } from "@earendil-works/elanor-react";
import { FolderOpenIcon } from "@earendil-works/pi-roam/v1/web";

const button = { borderRadius: 9, minHeight: 38, paddingInline: 14 };
type Props = {
  label: string;
  status: string;
  url: string;
  message: string;
  disabled: boolean;
  pending: boolean;
  act: (action: string, file?: File, callback?: string) => Promise<void>;
  children?: ReactNode;
};
const row = {
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: 10,
} as const;
export function GoogleControls({
  label,
  status,
  url,
  message,
  disabled,
  pending,
  act,
  children,
}: Props) {
  const [testing, setTesting] = useState(false);
  const callback = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [filename, setName] = useState("");
  const [reading, setReading] = useState(false);
  async function start() {
    const field = input.current;
    const file = field?.files?.[0];
    if (!field || !file) return;
    setReading(true);
    field.value = "";
    try {
      await act("begin", file);
    } finally {
      setName("");
      setReading(false);
    }
  }
  return (
    <fieldset
      aria-label={label}
      disabled={disabled || reading}
      style={{
        margin: "16px 0",
        padding: 16,
        border: "1px solid color-mix(in srgb, currentColor 14%, transparent)",
        borderRadius: 14,
        background: "color-mix(in srgb, currentColor 3%, transparent)",
        minWidth: 0,
      }}
    >
      <div style={{ fontWeight: 600, marginBottom: 12 }}>{label}</div>
      {status === "configured" ? (
        <>
          <div style={{ ...row, justifyContent: "space-between" }}>
            <span>Connected</span>
            <div style={row}>
              <Button
                style={button}
                hierarchy="secondary"
                pending={testing}
                onClick={async () => {
                  setTesting(true);
                  try {
                    await act("test");
                  } finally {
                    setTesting(false);
                  }
                }}
              >
                Test connection
              </Button>
              <Button
                style={button}
                hierarchy="secondary"
                semantic="negative"
                pending={pending && !testing}
                onClick={() => void act("remove")}
              >
                Disconnect
              </Button>
            </div>
          </div>
          {children}
        </>
      ) : status !== "empty" ? (
        status
      ) : url ? (
        <>
          <a target="_blank" rel="noopener noreferrer" href={url}>
            Authorize with Google ↗
          </a>
          <p>
            After Google opens the return page, come back here. If the page
            can’t load, copy its full address into the private field below.
            Never share it in chat.
          </p>
          <label style={{ display: "grid", gap: 6, marginBlock: 12 }}>
            Return URL (only if the page failed to load)
            <input
              ref={callback}
              type="password"
              autoComplete="off"
              spellCheck={false}
              maxLength={16384}
              placeholder="http://127.0.0.1:…"
              style={{
                font: "inherit",
                color: "inherit",
                background: "transparent",
                padding: 10,
                borderRadius: 8,
                border:
                  "1px solid color-mix(in srgb, currentColor 32%, transparent)",
                minWidth: 0,
              }}
            />
          </label>
          <div style={row}>
            <Button
              style={button}
              pending={pending}
              onClick={() => {
                const field = callback.current;
                const value = field?.value.trim() ?? "";
                if (field) field.value = "";
                void act("finish", undefined, value);
              }}
            >
              Finish connection
            </Button>
            <Button
              style={button}
              hierarchy="tertiary"
              onClick={() => void act("cancel")}
            >
              Cancel
            </Button>
          </div>
        </>
      ) : (
        <div style={row}>
          <input
            hidden
            aria-label={label}
            type="file"
            autoComplete="off"
            ref={input}
            accept=".json"
            onChange={(e) => setName(e.currentTarget.files?.[0]?.name ?? "")}
          />
          <div
            style={{
              ...row,
              flex: "1 1 250px",
              minWidth: 0,
              flexWrap: "nowrap",
            }}
          >
            <Button
              style={button}
              hierarchy="secondary"
              iconStart={<FolderOpenIcon />}
              onClick={() => input.current?.click()}
            >
              {filename ? "Change file" : "Choose JSON"}
            </Button>
            <span
              aria-live="polite"
              title={filename}
              style={{
                fontSize: "0.875em",
                opacity: 0.75,
                minWidth: 0,
                whiteSpace: "nowrap",
                textOverflow: "ellipsis",
                overflow: "hidden",
              }}
            >
              {filename || "No file selected"}
            </span>
          </div>
          <Button
            style={button}
            disabled={!filename || disabled}
            pending={reading || pending}
            onClick={() => void start()}
          >
            Start connection
          </Button>
        </div>
      )}
      {message && (
        <div role="status" style={{ marginTop: 12, fontSize: "0.9em" }}>
          {message}
        </div>
      )}
    </fieldset>
  );
}
