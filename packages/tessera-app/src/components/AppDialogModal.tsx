import { useEffect, useId, useRef, useState } from "react";
import type {
  Attachment,
  ConflictPolicy,
  DriveSyncMeta,
  SyncConflict,
  TaskPriority,
  TesseraItem,
  TonePreset,
  ToneSettings,
  ViewLens,
  Workspace
} from "@tessera/core";
import { formatTimeAgo } from "@tessera/core";
import { Bell, Cloud, Pin, Search } from "lucide-react";
import {
  checkAndroidNotificationPermission,
  checkAndroidOverlayPermission,
  copyTextToClipboard,
  isAndroidNative,
  isDesktopNative,
  openExternalUrl,
  requestAndroidNotificationPermission,
  requestAndroidOverlayPermission
} from "../services/storage";
import type { DialogConfig, DialogResult } from "./modalTypes";
import { FocusPortal } from "./focusPortal";

export function AppDialogModal({
  config,
  androidUi = false,
  onClose,
  onConfirm
}: {
  config: DialogConfig | null;
  androidUi?: boolean;
  onClose: () => void;
  onConfirm: (result: DialogResult) => void;
}) {
  const [value, setValue] = useState("");
  const [priority, setPriority] = useState<TaskPriority>("medium");
  const [minutes, setMinutes] = useState(25);
  const titleId = useId();
  const cardRef = useRef<HTMLDivElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const confirmBtnRef = useRef<HTMLButtonElement>(null);

  const clampMinutes = (m: number) => Math.min(480, Math.max(1, Number.isFinite(m) && m > 0 ? m : 25));

  useEffect(() => {
    if (!config) return;
    setValue(config.defaultValue ?? "");
    setPriority("medium");
    setMinutes(25);

    const prevFocused = document.activeElement as HTMLElement | null;
    const raf = window.requestAnimationFrame(() => {
      if (config.hasInput && (config.autoFocusInput ?? true)) return;
      const target = config.danger ? cancelBtnRef.current : confirmBtnRef.current;
      target?.focus();
    });
    return () => {
      window.cancelAnimationFrame(raf);
      if (prevFocused && typeof prevFocused.focus === "function" && prevFocused.isConnected) {
        prevFocused.focus();
      }
    };
  }, [config]);

  if (!config) return null;

  const submitDialog = () => {
    onConfirm({ value, priority, minutes: clampMinutes(minutes) });
  };

  const handleCardKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key === "Tab" && cardRef.current) {
      const focusable = Array.from(
        cardRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => el.offsetParent !== null);
      if (focusable.length === 0) return;
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !cardRef.current.contains(document.activeElement))) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  return (
    <FocusPortal androidUi={androidUi}>
      <div className="modal-backdrop app-dialog-backdrop" onClick={onClose}>
      <div
        ref={cardRef}
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleCardKeyDown}
      >
        <h3 id={titleId} style={{ margin: 0, fontFamily: "var(--font-display)" }}>{config.title}</h3>
        {config.message && (
          <p style={{ margin: 0, fontSize: "var(--fs-secondary)", color: "var(--text-secondary)", lineHeight: 1.45 }}>
            {config.message}
          </p>
        )}
        {config.hasInput && (
          <input
            autoFocus={config.autoFocusInput ?? true}
            type={config.inputType || "text"}
            min={config.inputMin}
            max={config.inputMax}
            inputMode={config.inputType === "number" ? "numeric" : undefined}
            className="inline-field"
            placeholder={config.placeholder}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                submitDialog();
              }
            }}
          />
        )}
        {config.quickMinuteOptions && config.quickMinuteOptions.length > 0 && (
          <div role="group" aria-label="Quick extension amounts" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {config.quickMinuteOptions.map((minutes) => (
              <button key={minutes} type="button" className={value === String(minutes) ? "primary-btn" : "pill-btn"}
                style={{ minHeight: 44 }} onClick={() => setValue(String(minutes))}>
                +{minutes}m
              </button>
            ))}
          </div>
        )}
        {config.showTaskExtras && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", fontSize: "var(--text-meta)" }}>
            <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
              Priority:
              <select
                className="select-pill"
                value={priority}
                onChange={(e) => setPriority(e.target.value as TaskPriority)}
              >
                <option value="critical">🔥 P0 Critical</option>
                <option value="high">🔴 P1 High</option>
                <option value="medium">🟡 P2 Normal</option>
                <option value="low">🟢 P3 Low</option>
              </select>
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
              Focus (min):
              <input
                type="number"
                min={1}
                max={480}
                className="inline-field"
                style={{ width: 68 }}
                value={minutes || ""}
                onChange={(e) => {
                  const v = e.target.value;
                  setMinutes(v === "" ? 0 : Math.min(480, Math.max(0, parseInt(v, 10) || 0)));
                }}
                onBlur={() => setMinutes((m) => clampMinutes(m))}
              />
            </label>
          </div>
        )}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
          <button ref={cancelBtnRef} type="button" className="pill-btn" onClick={onClose}>
            {config.cancelText || "Cancel"}
          </button>
          <button
            ref={confirmBtnRef}
            type="button"
            className="primary-btn"
            style={config.danger ? { background: "var(--danger)", color: "#fff" } : undefined}
            onClick={submitDialog}
          >
            {config.confirmText || "Confirm"}
          </button>
        </div>
      </div>
    </div>
    </FocusPortal>
  );
}
