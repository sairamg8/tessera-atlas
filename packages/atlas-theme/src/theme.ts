export type AtlasTheme = "light" | "obsidian";

export const ATLAS_THEME_ATTR = "data-atlas-theme";
export const ATLAS_THEME_STORAGE_KEY = "tessera_atlas_theme_v1";

export function normalizeAtlasTheme(raw: unknown): AtlasTheme {
  if (raw === "obsidian" || raw === "dark" || raw === "comfort-dark") {
    return "obsidian";
  }
  return "light";
}

export function toTesseraTheme(theme: AtlasTheme): "warm" | "obsidian" {
  return theme === "obsidian" ? "obsidian" : "warm";
}

export function toLoreweftTheme(theme: AtlasTheme): "light" | "dark" {
  return theme === "obsidian" ? "dark" : "light";
}

export function getThemeMetaColor(theme: AtlasTheme): string {
  return theme === "obsidian" ? "#0a0d14" : "#f6f8fc";
}

export function applyAtlasTheme(theme: AtlasTheme, doc?: Document | null): void {
  const targetDoc = doc ?? (typeof document !== "undefined" ? document : null);
  if (!targetDoc) return;
  targetDoc.documentElement?.setAttribute(ATLAS_THEME_ATTR, theme);
  const metaTheme = targetDoc.querySelector?.('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute("content", getThemeMetaColor(theme));
  }
}
