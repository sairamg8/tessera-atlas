interface AndroidNativeBridge {
  setSystemBarTheme?: (isLight: boolean, bgHex: string) => void;
  openExternalUrl?: (url: string) => void;
  openLocalFile?: (absPath: string) => boolean;
  mirrorAutoBackup?: (fileName: string, content: string) => boolean;
  copyText?: (text: string) => void;
  getClampedFontScale?: () => number;
  hapticTick?: (kind: "tick" | "confirm" | "context") => void;
  moveToBack?: () => void;
  copyContentUriToCacheJson?: (uriStr: string) => string | null;
  deleteCachedImportFile?: (absPath: string) => boolean;
}

export function getAndroidBridge(): AndroidNativeBridge | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { LoreweftAndroid?: AndroidNativeBridge };
  return w.LoreweftAndroid ?? null;
}

export function getAndroidClampedFontScale(): number {
  const bridge = getAndroidBridge();
  const raw = bridge?.getClampedFontScale?.();
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return Math.min(1.35, Math.max(0.85, raw));
  }
  return 1;
}

export function triggerAndroidHaptic(kind: "tick" | "confirm" | "context" = "tick"): void {
  const bridge = getAndroidBridge();
  if (bridge?.hapticTick) {
    bridge.hapticTick(kind);
    return;
  }
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    navigator.vibrate(kind === "confirm" ? 14 : 8);
  }
}

export function moveAndroidTaskToBack(): void {
  getAndroidBridge()?.moveToBack?.();
}

export function syncAndroidSystemBarTheme(theme: "light" | "warm-light" | "dark" | "comfort-dark"): void {
  const bridge = getAndroidBridge();
  if (!bridge?.setSystemBarTheme) return;
  const isLight = theme === "light" || theme === "warm-light";
  const bgMap: Record<typeof theme, string> = {
    light: "#FAF9F7",
    "warm-light": "#F6EFE4",
    dark: "#141517",
    "comfort-dark": "#1B1816",
  };
  bridge.setSystemBarTheme(isLight, bgMap[theme]);
}

export function openAndroidExternalUrl(url: string): boolean {
  const bridge = getAndroidBridge();
  if (bridge?.openExternalUrl) {
    bridge.openExternalUrl(url);
    return true;
  }
  window.open(url, "_blank", "noopener,noreferrer");
  return false;
}

export function mirrorAndroidAutoBackup(fileName: string, content: string): boolean {
  const bridge = getAndroidBridge();
  if (!bridge?.mirrorAutoBackup) return false;
  try {
    return bridge.mirrorAutoBackup(fileName, content);
  } catch {
    return false;
  }
}

export function copyTextWithNativeFallback(text: string): void {
  const bridge = getAndroidBridge();
  if (bridge?.copyText) {
    bridge.copyText(text);
  }
  if (navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(text).catch(() => {});
  }
}
