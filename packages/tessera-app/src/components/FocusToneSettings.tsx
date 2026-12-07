import { AtlasSelect } from "@atlas/theme/AtlasSelect";
import type { TonePreset, ToneSettings } from "@tessera/core";
import { Bell, Square, Trash2, Volume2, VolumeX } from "lucide-react";
import { clampAlarmVolume, useAlarmPreview } from "../hooks/useAlarmPreview";
import { SETTINGS_CARD_STYLE, SETTINGS_ROW_STYLE } from "./settingsStyles";

interface FocusToneSettingsProps {
  toneSettings: ToneSettings;
  ambientPlaying: boolean;
  onUpdateTones: (next: ToneSettings) => void;
  onPreviewTone: (next: ToneSettings) => void;
  onToggleAmbient: () => void;
  onShowToast?: (message: string) => void;
}

export function FocusToneSettings({
  toneSettings,
  ambientPlaying,
  onUpdateTones,
  onToggleAmbient,
  onShowToast
}: FocusToneSettingsProps) {
  const cardStyle = SETTINGS_CARD_STYLE;
  const rowStyle = SETTINGS_ROW_STYLE;
  const alarmVolume = clampAlarmVolume(toneSettings.alarmVolume);
  const {
    android,
    isTestingAlarm,
    toggleTestAlarm,
    previewToneChange,
    updateLiveVolume,
    handleUploadCustomFile,
    clearCustomAudio
  } = useAlarmPreview(true, toneSettings, onShowToast);

  const handleVolumeChange = (nextVol: number) => {
    const clamped = clampAlarmVolume(nextVol);
    onUpdateTones({ ...toneSettings, alarmVolume: clamped });
    updateLiveVolume(clamped);
  };

  return (
      <div style={cardStyle}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Bell size={17} color="var(--accent-primary)" />
          <h3 style={{ margin: 0, fontSize: "var(--text-title)", lineHeight: 1.25 }}>Focus Timer &amp; Completion Tones</h3>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={rowStyle}>
            <span style={{ fontWeight: 500 }}>Alarm &amp; Alert Volume</span>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span
                style={{
                  fontSize: "var(--text-meta)",
                  fontWeight: 600,
                  minWidth: 42,
                  textAlign: "right",
                  color: alarmVolume === 0 ? "var(--text-muted)" : "var(--text-primary)",
                  fontVariantNumeric: "tabular-nums"
                }}
              >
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

          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <button
              type="button"
              className="icon-btn"
              aria-label={alarmVolume === 0 ? "Unmute alarm volume" : "Mute alarm volume"}
              onClick={() => handleVolumeChange(alarmVolume === 0 ? 85 : 0)}
              style={{ flexShrink: 0 }}
            >
              {alarmVolume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
            </button>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={alarmVolume}
              aria-label="Alarm and alert volume"
              onChange={(e) => handleVolumeChange(Number(e.target.value))}
              style={{
                flex: 1,
                accentColor: "var(--accent-primary)",
                cursor: "pointer",
                height: 6
              }}
            />
          </div>

          <p style={{ margin: 0, fontSize: "var(--text-meta)", color: "var(--text-secondary)", lineHeight: 1.45 }}>
            {android
              ? "Plays on Android's Alarm channel at this exact level — even if your phone's silent or notification volume is muted — then restores your system alarm volume automatically. Press any Volume button or the Power button while ringing to silence."
              : "Controls the loudness of focus completion alarms, overtime reminders, and break chimes."}
          </p>
        </div>

        <div style={rowStyle}>
          <span>Completion Tone Preset</span>
          <AtlasSelect<TonePreset>
            ariaLabel="Completion Tone Preset"
            align="right"
            className="select-pill"
            value={toneSettings.preset}
            onChange={(nextPreset) => {
              if (nextPreset === "custom" && !toneSettings.customDataUrl) {
                onShowToast?.("Upload an MP3/WAV/OGG file first to use Custom Audio.");
              }
              const next = { ...toneSettings, preset: nextPreset };
              onUpdateTones(next);
              void previewToneChange(next);
            }}
            options={[
              { value: "chime", label: "Warm Chime (Default)" },
              { value: "bell", label: "Crystal Bell" },
              { value: "sine", label: "528 Hz Pure Sine" },
              { value: "gong", label: "Zen Gong" },
              ...(android ? [{ value: "system" as TonePreset, label: "Device Default Alarm" }] : []),
              { value: "custom", label: "Custom Audio File" },
            ]}
          />
        </div>

        <div style={rowStyle}>
          <span style={{ color: "var(--text-secondary)" }}>
            Custom audio: <strong>{toneSettings.customName || "None selected"}</strong>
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
                  handleUploadCustomFile(file, onUpdateTones);
                }}
              />
            </label>
            {toneSettings.customDataUrl && (
              <button
                type="button"
                className="icon-btn"
                aria-label="Clear custom audio file"
                title="Clear custom audio file"
                onClick={() => clearCustomAudio(onUpdateTones)}
              >
                <Trash2 size={14} />
              </button>
            )}
          </div>
        </div>

        <div style={rowStyle}>
          <span>Completion Alarm Duration (Android)</span>
          <AtlasSelect
            ariaLabel="Completion Alarm Duration"
            align="right"
            className="select-pill"
            value={String(toneSettings.alarmDurationSec ?? 30)}
            onChange={(val) => onUpdateTones({ ...toneSettings, alarmDurationSec: Number(val) })}
            options={[
              { value: "30", label: "30 seconds" },
              { value: "45", label: "45 seconds" },
              { value: "60", label: "60 seconds (1 min)" },
            ]}
          />
        </div>

        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "var(--text-secondary)", cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={toneSettings.overtimeNudge15m}
            onChange={(e) => onUpdateTones({ ...toneSettings, overtimeNudge15m: e.target.checked })}
          />
          <span>Gentle chime reminder every 15 minutes during Overtime</span>
        </label>

        <div style={rowStyle}>
          <span>Ambient Focus Soundscape</span>
          <button type="button" className="pill-btn" onClick={onToggleAmbient}>
            {ambientPlaying ? "Pause Focus Hum" : "Play Focus Hum"}
          </button>
        </div>
      </div>
  );
}
