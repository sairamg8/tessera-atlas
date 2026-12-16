import { useCallback, useEffect, useState } from "react";
import { atlasBus } from "@atlas/shared";
import { AtlasSelect } from "@atlas/theme/AtlasSelect";
import type { AppPreferences, ToneSettings, UiDensityMode } from "@tessera/core";
import { Database, Layers } from "lucide-react";
import { AutoBackupsCard } from "./AutoBackupsCard";
import {
  checkAndroidBatteryOptimizationExemption,
  checkAndroidExactAlarmPermission,
  checkAndroidNotificationPermission,
  checkAndroidOverlayPermission,
  isAndroidNative
} from "../services/storage";
import { AndroidPermissionSettings } from "./AndroidPermissionSettings";
import { FocusToneSettings } from "./FocusToneSettings";
import { MediaStorageSettings } from "./MediaStorageSettings";
import { SETTINGS_CARD_STYLE, SETTINGS_ROW_STYLE } from "./settingsStyles";

interface SettingsViewProps {
  prefs: AppPreferences;
  toneSettings: ToneSettings;
  ambientPlaying: boolean;
  onUpdatePrefs: (updater: (prev: AppPreferences) => AppPreferences) => void;
  onUpdateTones: (next: ToneSettings) => void;
  onPreviewTone: (next: ToneSettings) => void;
  onToggleAmbient: () => void;
  onExportBackup: () => void;
  onImportBackupFile: (file: File) => void;
  onShowToast?: (message: string) => void;
}

export function SettingsView({
  prefs,
  toneSettings,
  ambientPlaying,
  onUpdatePrefs,
  onUpdateTones,
  onPreviewTone,
  onToggleAmbient,
  onExportBackup,
  onImportBackupFile,
  onShowToast
}: SettingsViewProps) {
  const android = isAndroidNative();
  const [overlayGranted, setOverlayGranted] = useState<boolean | null>(null);
  const [notifGranted, setNotifGranted] = useState<boolean | null>(null);
  const [exactAlarmGranted, setExactAlarmGranted] = useState<boolean | null>(null);
  const [batteryExemptGranted, setBatteryExemptGranted] = useState<boolean | null>(null);

  const refreshAndroidPermissions = useCallback(async () => {
    if (!android) return;
    const [ov, nf, exact, batt] = await Promise.all([
      checkAndroidOverlayPermission(),
      checkAndroidNotificationPermission(),
      checkAndroidExactAlarmPermission(),
      checkAndroidBatteryOptimizationExemption()
    ]);
    setOverlayGranted(ov);
    setNotifGranted(nf);
    setExactAlarmGranted(exact);
    setBatteryExemptGranted(batt);
  }, [android]);

  useEffect(() => {
    void refreshAndroidPermissions();
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void refreshAndroidPermissions();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [refreshAndroidPermissions]);

  const cardStyle = SETTINGS_CARD_STYLE;
  const rowStyle = SETTINGS_ROW_STYLE;

  const [section, setSection] = useState<"focus" | "media" | "layout" | "backup">("focus");
  const sections: Array<{ id: typeof section; label: string }> = [
    { id: "focus", label: "Focus & Alerts" },
    { id: "media", label: "Media" },
    { id: "layout", label: "Layout" },
    { id: "backup", label: "Backup" }
  ];

  return (
    <div className="scroll-view settings-scroll-host">
      <section className="settings-view">
        <div>
        <h2 style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: "var(--text-headline)", lineHeight: 1.25 }}>
          Action Settings
        </h2>
        <p style={{ margin: "4px 0 0", fontSize: "var(--fs-secondary)", color: "var(--text-secondary)" }}>
          Configure FlexPomo tones, Android permissions, workflow layout, and local JSON backups.
        </p>
        <div className="tasks-sub-tabs" role="tablist" aria-label="Settings sections" style={{ marginTop: 12 }}>
          {sections.map((sec) => (
            <button
              key={sec.id}
              type="button"
              role="tab"
              aria-selected={section === sec.id}
              className={`tasks-sub-tab ${section === sec.id ? "active" : ""}`}
              onClick={() => setSection(sec.id)}
            >
              <span>{sec.label}</span>
            </button>
          ))}
        </div>
      </div>

      {section === "focus" && (
      <>
      {android && (
      <AndroidPermissionSettings
        android={android}
        overlayGranted={overlayGranted}
        notifGranted={notifGranted}
        exactAlarmGranted={exactAlarmGranted}
        batteryExemptGranted={batteryExemptGranted}
        refreshAndroidPermissions={refreshAndroidPermissions}
      />
      )}

      <FocusToneSettings
        toneSettings={toneSettings}
        ambientPlaying={ambientPlaying}
        onUpdateTones={onUpdateTones}
        onPreviewTone={onPreviewTone}
        onToggleAmbient={onToggleAmbient}
        onShowToast={onShowToast}
      />
      </>
      )}

      {section === "media" && (
      <MediaStorageSettings
        android={android}
        prefs={prefs}
        onUpdatePrefs={onUpdatePrefs}
        onShowToast={onShowToast}
      />
      )}

      {/* Action Workflow & Layout */}
      {section === "layout" && (
      <div style={cardStyle}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Layers size={17} color="var(--accent-primary)" />
          <h3 style={{ margin: 0, fontSize: "var(--text-title)", lineHeight: 1.25 }}>Workflow &amp; Layout</h3>
        </div>

        <div style={rowStyle}>
          <span>UI Density</span>
          <div className="theme-choice-group" role="group" aria-label="UI Density">
            {(
              [
                { key: "compact", label: "Compact" },
                { key: "default", label: "Default" },
                { key: "large", label: "Large" }
              ] as Array<{ key: UiDensityMode; label: string }>
            ).map((opt) => {
              const active = (prefs.uiDensity ?? "default") === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  className={`theme-choice${active ? " active" : ""}`}
                  aria-pressed={active}
                  onClick={() => onUpdatePrefs((p) => ({ ...p, uiDensity: opt.key }))}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <label style={rowStyle}>
          <span>Editor Font Size ({prefs.docFontSize ?? 16}px)</span>
          <input
            type="range"
            min={13}
            max={22}
            step={1}
            aria-label="Editor Font Size"
            value={prefs.docFontSize ?? 16}
            onChange={(e) => onUpdatePrefs((p) => ({ ...p, docFontSize: Number(e.target.value) || 16 }))}
          />
        </label>

        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "var(--fs-secondary)", cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={prefs.singleWipMode !== false}
            onChange={(e) => onUpdatePrefs((p) => ({ ...p, singleWipMode: e.target.checked }))}
          />
          <span>Single-WIP Auto-Hold (automatically pause &amp; hold previous In Progress task)</span>
        </label>

        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "var(--fs-secondary)", cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={prefs.autoStartNewTasks === true}
            onChange={(e) => onUpdatePrefs((p) => ({ ...p, autoStartNewTasks: e.target.checked }))}
          />
          <span>Auto-start new tasks when focus is idle</span>
        </label>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginTop: 6 }}>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "var(--fs-secondary)", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={prefs.autoStartNextTask === true}
              onChange={(e) => onUpdatePrefs((p) => ({ ...p, autoStartNextTask: e.target.checked }))}
            />
            <span>Auto-start next task when completing focus</span>
          </label>
          {prefs.autoStartNextTask === true && (
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: "var(--text-meta)", color: "var(--text-secondary)" }}>
              <span>after</span>
              <select
                className="inline-field"
                value={prefs.autoStartNextDelaySec ?? 10}
                onChange={(e) => onUpdatePrefs((p) => ({ ...p, autoStartNextDelaySec: Number(e.target.value) || 10 }))}
              >
                <option value={5}>5s</option>
                <option value={10}>10s</option>
                <option value={15}>15s</option>
                <option value={30}>30s</option>
                <option value={60}>60s</option>
              </select>
            </label>
          )}
        </div>
        <p style={{ margin: "-8px 0 0 26px", fontSize: "var(--text-meta)", color: "var(--text-secondary)" }}>
          Default when adding a task while no focus session is active (can also be toggled per task while creating).
        </p>
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "var(--fs-secondary)", cursor: "pointer", marginTop: 6 }}>
          <input
            type="checkbox"
            checked={prefs.expandedPlanning === true}
            onChange={(e) =>
              onUpdatePrefs((p) => ({
                ...p,
                expandedPlanning: e.target.checked,
                ...(!e.target.checked && p.view === "desk" ? { view: "tasks" } : {})
              }))
            }
          />
          <span>Expanded Planning (enable Desk &amp; sequence linking in Todos)</span>
        </label>

        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "var(--fs-secondary)", cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={prefs.autoCarryForwardTodos !== false}
            onChange={(e) => {
              const enabled = e.target.checked;
              try {
                localStorage.setItem("tessera_auto_carry_todos_v1", enabled ? "true" : "false");
              } catch {
                // Ignore storage write errors
              }
              atlasBus.emit("todos-carryover-setting-changed", { enabled });
              onUpdatePrefs((p) => ({ ...p, autoCarryForwardTodos: enabled }));
            }}
          />
          <span>Auto-carry forward unfinished tasks to Today</span>
        </label>

        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "var(--fs-secondary)", cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={prefs.controlsHidden}
            onChange={(e) => onUpdatePrefs((p) => ({ ...p, controlsHidden: e.target.checked }))}
          />
          <span>Hide Top Controls (shortcut: H)</span>
        </label>

        <div style={rowStyle}>
          <span>Table Rows Per Page</span>
          <AtlasSelect
            ariaLabel="Table Rows Per Page"
            align="right"
            className="select-pill"
            value={String(prefs.tablePageSize)}
            onChange={(val) => onUpdatePrefs((p) => ({ ...p, tablePageSize: Number(val) || 25 }))}
            options={[
              { value: "15", label: "15 rows" },
              { value: "25", label: "25 rows" },
              { value: "50", label: "50 rows" },
              { value: "100", label: "100 rows" },
            ]}
          />
        </div>
      </div>

      )}

      {/* Action Local JSON Backup */}
      {section === "backup" && (
      <div style={cardStyle}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Database size={17} color="var(--accent-primary)" />
          <h3 style={{ margin: 0, fontSize: "var(--text-title)", lineHeight: 1.25 }}>Action JSON Backup</h3>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <button type="button" className="pill-btn" onClick={onExportBackup}>
            Export JSON Backup
          </button>
          <label className="pill-btn" style={{ cursor: "pointer" }}>
            <span>Import JSON Backup</span>
            <input
              type="file"
              accept="application/json"
              style={{ display: "none" }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onImportBackupFile(f);
                e.target.value = "";
              }}
            />
          </label>
        </div>
      </div>
      )}
      {section === "backup" && <AutoBackupsCard cardStyle={cardStyle} onRestore={onImportBackupFile} />}
      </section>
    </div>
  );
}
