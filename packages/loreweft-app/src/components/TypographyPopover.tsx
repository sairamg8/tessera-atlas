import { FONT_PRESET_MAP, useVaultStore } from "../store/useVaultStore";
import type { FontPreset, UiScaleMode } from "../types/vault";

const UI_SCALE_OPTIONS: Array<{ id: UiScaleMode; label: string }> = [
  { id: "auto", label: "Auto" },
  { id: "compact", label: "Compact" },
  { id: "default", label: "Default" },
  { id: "large", label: "Large" },
];

export function TypographyPopover() {
  const { typography, setTypography, resetTypography } = useVaultStore();
  return (
    <div className="popover">
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          paddingBottom: 8,
          marginBottom: 12,
          borderBottom: "1px solid var(--border-subtle)",
        }}
      >
        <span style={{ fontWeight: 600 }}>Typography &amp; Reading Comfort</span>
        <button
          onClick={resetTypography}
          style={{
            background: "none",
            border: "none",
            color: "var(--link)",
            cursor: "pointer",
            fontSize: "var(--text-micro)",
          }}
        >
          Reset
        </button>
      </div>

      <div style={{ marginBottom: 12 }}>
        <div style={{ color: "var(--text-secondary)", marginBottom: 6, fontWeight: 500 }}>
          Font Family
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
          {(Object.keys(FONT_PRESET_MAP) as FontPreset[]).map((key) => {
            const preset = FONT_PRESET_MAP[key];
            const active = typography.fontPreset === key;
            return (
              <button
                key={key}
                onClick={() => setTypography({ fontPreset: key })}
                style={{
                  padding: "7px 9px",
                  borderRadius: 8,
                  border: `1px solid ${active ? "var(--accent)" : "var(--border-subtle)"}`,
                  background: active ? "var(--accent-soft)" : "var(--bg-surface)",
                  textAlign: "left",
                  cursor: "pointer",
                }}
              >
                <div style={{ fontWeight: 600, fontFamily: preset.cssVar }}>{preset.label}</div>
                <div style={{ fontSize: "var(--text-micro)", color: "var(--text-secondary)" }}>{preset.sub}</div>
              </button>
            );
          })}
        </div>
      </div>

      <div style={{ marginBottom: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
          <span style={{ color: "var(--text-secondary)" }}>Prose Font Size</span>
          <span className="lw-tabular" style={{ fontFamily: "var(--font-mono)" }}>{typography.fontSize}px</span>
        </div>
        <input
          type="range"
          min={14}
          max={20}
          step={0.5}
          value={typography.fontSize}
          onChange={(e) => setTypography({ fontSize: Number(e.target.value) })}
          style={{ width: "100%", accentColor: "var(--accent)" }}
        />
      </div>

      <div style={{ marginBottom: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
          <span style={{ color: "var(--text-secondary)" }}>Line Spacing</span>
          <span className="lw-tabular" style={{ fontFamily: "var(--font-mono)" }}>{typography.lineHeight.toFixed(2)}</span>
        </div>
        <input
          type="range"
          min={1.45}
          max={2.0}
          step={0.02}
          value={typography.lineHeight}
          onChange={(e) => setTypography({ lineHeight: Number(e.target.value) })}
          style={{ width: "100%", accentColor: "var(--accent)" }}
        />
      </div>

      <div style={{ marginBottom: 12 }}>
        <div style={{ color: "var(--text-secondary)", marginBottom: 6, fontWeight: 500 }}>
          UI Chrome Scale
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6 }}>
          {UI_SCALE_OPTIONS.map((opt) => {
            const active = (typography.uiScale ?? "auto") === opt.id;
            return (
              <button
                key={opt.id}
                onClick={() => setTypography({ uiScale: opt.id })}
                style={{
                  padding: "6px 0",
                  borderRadius: 7,
                  border: `1px solid ${active ? "var(--accent)" : "var(--border-subtle)"}`,
                  background: active ? "var(--accent-soft)" : "var(--bg-surface)",
                  cursor: "pointer",
                  fontSize: "var(--text-micro)",
                  fontWeight: 500,
                }}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <div style={{ color: "var(--text-secondary)", marginBottom: 6, fontWeight: 500 }}>
          Reading Width
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
          {(["62ch", "70ch", "100%"] as const).map((w) => (
            <button
              key={w}
              onClick={() => setTypography({ measure: w })}
              style={{
                padding: "5px 0",
                borderRadius: 7,
                border: `1px solid ${typography.measure === w ? "var(--accent)" : "var(--border-subtle)"}`,
                background: typography.measure === w ? "var(--accent-soft)" : "var(--bg-surface)",
                cursor: "pointer",
                fontSize: "var(--text-micro)",
                fontWeight: 500,
              }}
            >
              {w === "62ch" ? "Focused" : w === "70ch" ? "Balanced" : "Wide"}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
