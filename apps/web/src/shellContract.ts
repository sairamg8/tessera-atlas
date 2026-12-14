import type { AtlasMode } from "./bridge/atlasUri.ts";
import type { AtlasPaneId } from "./shellPanePolicy.ts";

export const ATLAS_MODE_STORAGE_KEY = "tessera_atlas_active_mode_v1";
export const ATLAS_THEME_STORAGE_KEY = "tessera_atlas_theme_v1";

function resolveStorage(storage?: Pick<Storage, "getItem"> | null): Pick<Storage, "getItem"> | null {
  if (storage !== undefined) return storage;
  return typeof localStorage !== "undefined" ? localStorage : null;
}

export function loadInitialMode(storage?: Pick<Storage, "getItem"> | null): AtlasMode {
  try {
    const saved = resolveStorage(storage)?.getItem(ATLAS_MODE_STORAGE_KEY);
    if (saved === "action" || saved === "knowledge") return saved;
  } catch {
    // Ignore storage read errors
  }
  return "action";
}

export function normalizeNextMode(next: AtlasMode): AtlasMode {
  return next === "knowledge" ? "knowledge" : "action";
}

export function loadInitialIsDark(storage?: Pick<Storage, "getItem"> | null): boolean {
  try {
    const unified = resolveStorage(storage)?.getItem(ATLAS_THEME_STORAGE_KEY);
    if (unified === "obsidian") return true;
    if (unified === "warm") return false;
  } catch {
    // Ignore storage read errors
  }
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    try {
      return window.matchMedia("(prefers-color-scheme: dark)").matches;
    } catch {
      // Ignore matchMedia errors
    }
  }
  return false;
}

export function parseThemeSyncDetail(detail: unknown): boolean | null {
  if (!detail || typeof detail !== "object") return null;
  const dark = (detail as { dark?: unknown }).dark;
  return typeof dark === "boolean" ? dark : null;
}

export function dispatchAtlasBack(
  state: {
    focusActivityOpen?: boolean;
    syncCliOpen?: boolean;
    syncModalOpen: boolean;
    globalSettingsOpen: boolean;
    paletteOpen: boolean;
    mode: AtlasMode;
    activeSplitPane: AtlasPaneId;
  },
  handlers: {
    closeFocusActivity?: () => void;
    closeSyncCli?: () => void;
    closeSyncModal: () => void;
    closeGlobalSettings: () => void;
    closePalette: () => void;
    handleTesseraBack?: () => boolean;
    handleLoreweftBack?: () => boolean;
  }
): boolean {
  if (state.focusActivityOpen) {
    handlers.closeFocusActivity?.();
    return true;
  }
  if (state.syncCliOpen) {
    handlers.closeSyncCli?.();
    return true;
  }
  if (state.syncModalOpen) {
    handlers.closeSyncModal();
    return true;
  }
  if (state.globalSettingsOpen) {
    handlers.closeGlobalSettings();
    return true;
  }
  if (state.paletteOpen) {
    handlers.closePalette();
    return true;
  }
  if (
    typeof document !== "undefined" &&
    document.querySelector(".atlas-focus-portal-host :is(.conflict-resolver-backdrop, .app-dialog-backdrop, .focus-complete-backdrop, .android-sheet-backdrop, .focus-popover-backdrop)") &&
    handlers.handleTesseraBack?.()
  ) {
    return true;
  }
  if (state.mode === "action" && handlers.handleTesseraBack?.()) {
    return true;
  }
  if (state.mode === "knowledge" && handlers.handleLoreweftBack?.()) {
    return true;
  }
  if (state.mode === "split") {
    if (state.activeSplitPane === "knowledge") {
      if (handlers.handleLoreweftBack?.()) return true;
      if (handlers.handleTesseraBack?.()) return true;
    } else {
      if (handlers.handleTesseraBack?.()) return true;
      if (handlers.handleLoreweftBack?.()) return true;
    }
  }
  return false;
}
