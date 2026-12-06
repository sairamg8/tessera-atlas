import type { TonePreset, ToneSettings } from "@tessera/core";
import { Bell, Square, Trash2, Volume2, VolumeX } from "lucide-react";
import { clampAlarmVolume, useAlarmPreview } from "../hooks/useAlarmPreview";
import {
  checkAndroidBatteryOptimizationExemption,
  checkAndroidExactAlarmPermission,
  checkAndroidNotificationPermission,
  checkAndroidOverlayPermission,
  isAndroidNative,
  requestAndroidBatteryOptimizationExemption,
  requestAndroidExactAlarmPermission,
  requestAndroidNotificationPermission,
  requestAndroidOverlayPermission
} from "../services/storage";

export function ToneSettingsModal({
  open,
  settings,
  onClose,
  onUpdate,
  onShowToast
}: {
  open: boolean;
  settings: ToneSettings;
  onClose: () => void;
  onUpdate: (next: ToneSettings) => void;
  onPreview?: (next: ToneSettings) => void;
  onShowToast?: (message: string) => void;
}) {
  const {
    android,
    isTestingAlarm,
    toggleTestAlarm,
    previewToneChange,
    updateLiveVolume,
    handleUploadCustomFile,
    clearCustomAudio,
    stopPreviewAndTest
  } = useAlarmPreview(open, settings, onShowToast);

  if (!open) return null;
  const alarmVolume = clampAlarmVolume(settings.alarmVolume);

  const handleVolumeChange = (nextVol: number) => {
    const clamped = clampAlarmVolume(nextVol);
    onUpdate({ ...settings, alarmVolume: clamped });
    updateLiveVolume(clamped);
  };

  const handleClose = () => {
    stopPreviewAndTest();
    onClose();
  };

  return (
    <div className="modal-backdrop" onClick={handleClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Bell size={18} color="var(--accent-primary)" />
          <h3 style={{ margin: 0, fontFamily: "var(--font-display)" }}>Completion Tones &amp; Overtime</h3>
        </div>
        <p style={{ margin: 0, fontSize: "var(--text-meta)", color: "var(--text-secondary)", lineHeight: 1.45 }}>
          At <code>00:00</code>, your chosen tone plays and focus waits for you to extend, continue into{" "}
          <code>+MM:SS OT</code> Overtime, or complete the task.
        </p>

        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "var(--text-meta)" }}>
            <span>Alarm &amp; Alert Volume:</span>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
                {alarmVolume === 0 ? "Muted" : `${alarmVolume}%`}
              </span>
              <button
                type="button"
                className={`pill-btn${isTestingAlarm ? " active" : ""}`}
                onClick={toggleTestAlarm}
                disabled={alarmVolume === 0 && !isTestingAlarm}
                title={alarmVolume === 0 && !isTestingAlarm ? "Raise volume above 0% to test alarm" : undefined}
                aria-pressed={isTestingAlarm}
              >
                {isTestingAlarm ? <Square size={12} /> : <Volume2 size={13} />}
                <span>{isTestingAlarm ? "Stop Test" : "Test Alarm"}</span>
              </button>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button
              type="button"
              className="icon-btn"
              aria-label={alarmVolume === 0 ? "Unmute alarm volume" : "Mute alarm volume"}
              onClick={() => handleVolumeChange(alarmVolume === 0 ? 85 : 0)}
            >
              {alarmVolume === 0 ? <VolumeX size={15} /> : <Volume2 size={15} />}
            </button>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={alarmVolume}
              aria-label="Alarm and alert volume"
              onChange={(e) => handleVolumeChange(Number(e.target.value))}
              style={{ flex: 1, accentColor: "var(--accent-primary)", cursor: "pointer" }}
            />
          </div>
          {android && (
            <span style={{ fontSize: "var(--text-meta)", color: "var(--text-muted)", lineHeight: 1.4 }}>
              Overrides system silence while ringing and restores your phone&apos;s alarm volume after. Press Volume or Power button to silence.
            </span>
          )}
        </div>

        <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "var(--text-meta)" }}>
          <span>Completion Tone Preset:</span>
          <select
            className="select-pill"
            value={settings.preset}
            onChange={(e) => {
              const nextPreset = e.target.value as TonePreset;
              if (nextPreset === "custom" && !settings.customDataUrl) {
                onShowToast?.("Upload an MP3/WAV/OGG file first to use Custom Audio.");
              }
              const next = { ...settings, preset: nextPreset };
              onUpdate(next);
              void previewToneChange(next);
            }}
          >
            <option value="chime">Warm Chime (Default)</option>
            <option value="bell">Crystal Bell</option>
            <option value="sine">528 Hz Pure Sine</option>
            <option value="gong">Zen Gong</option>
            {android && <option value="system">Device Default Alarm</option>}
            <option value="custom">Custom Audio File</option>
          </select>
        </label>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: "var(--text-meta)", color: "var(--text-muted)" }}>
            Custom audio: <strong>{settings.customName || "None selected"}</strong>
          </span>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <label className="pill-btn" style={{ cursor: "pointer" }}>
              <span>Upload MP3/WAV/OGG</span>
              <input
                type="file"
                accept="audio/*"
                style={{ display: "none" }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  handleUploadCustomFile(file, onUpdate);
                }}
              />
            </label>
            {settings.customDataUrl && (
              <button
                type="button"
                className="icon-btn"
                aria-label="Clear custom audio file"
                title="Clear custom audio file"
                onClick={() => clearCustomAudio(onUpdate)}
              >
                <Trash2 size={14} />
              </button>
            )}
          </div>
        </div>

        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "var(--text-meta)", cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={settings.overtimeNudge15m}
            onChange={(e) => onUpdate({ ...settings, overtimeNudge15m: e.target.checked })}
          />
          <span>Gentle chime reminder every 15 minutes during Overtime</span>
        </label>

        <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "var(--text-meta)" }}>
          <span>Completion Alarm Duration (Android):</span>
          <select
            className="select-pill"
            value={settings.alarmDurationSec ?? 30}
            onChange={(e) => onUpdate({ ...settings, alarmDurationSec: Number(e.target.value) })}
          >
            <option value={30}>30 seconds</option>
            <option value={45}>45 seconds</option>
            <option value={60}>60 seconds (1 min)</option>
          </select>
        </label>

        {isAndroidNative() && (
          <>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, fontSize: "var(--text-meta)" }}>
              <span>Floating Bubble (Display over other apps):</span>
              <button
                type="button"
                className="pill-btn"
                onClick={async () => {
                  const granted = await checkAndroidOverlayPermission();
                  if (!granted) {
                    await requestAndroidOverlayPermission();
                  }
                }}
              >
                Grant Permission
              </button>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, fontSize: "var(--text-meta)" }}>
              <span>Focus Notifications (Android 13+):</span>
              <button
                type="button"
                className="pill-btn"
                onClick={async () => {
                  const granted = await checkAndroidNotificationPermission();
                  if (!granted) {
                    await requestAndroidNotificationPermission();
                  }
                }}
              >
                Allow Alerts
              </button>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, fontSize: "var(--text-meta)" }}>
              <span>Exact Focus Alarms (Android 12+):</span>
              <button
                type="button"
                className="pill-btn"
                onClick={async () => {
                  const granted = await checkAndroidExactAlarmPermission();
                  if (!granted) {
                    await requestAndroidExactAlarmPermission();
                  }
                }}
              >
                Allow Exact Alarm
              </button>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, fontSize: "var(--text-meta)" }}>
              <span>Unrestricted Background (Battery):</span>
              <button
                type="button"
                className="pill-btn"
                onClick={async () => {
                  const granted = await checkAndroidBatteryOptimizationExemption();
                  if (!granted) {
                    await requestAndroidBatteryOptimizationExemption();
                  }
                }}
              >
                Allow Background
              </button>
            </div>
          </>
        )}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button type="button" className="primary-btn" onClick={handleClose}>Done</button>
        </div>
      </div>
    </div>
  );
}
