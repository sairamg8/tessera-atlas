import type { CSSProperties } from "react";

export const SETTINGS_CARD_STYLE: CSSProperties = {
  background: "var(--surface-card)",
  border: "1px solid var(--border-subtle)",
  borderRadius: 16,
  padding: 18,
  display: "flex",
  flexDirection: "column",
  gap: 14,
  boxShadow: "var(--shadow-card)"
};

export const SETTINGS_ROW_STYLE: CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  gap: 12,
  flexWrap: "wrap",
  fontSize: "var(--text-secondary)"
};
