import { getCapacitorNativePlugin, getLoreweftAndroidCompat } from "./tauriAndroidAdapter.ts";

export function syncAndroidSystemBarTheme(theme: "warm" | "obsidian"): void {
  const plugin = getCapacitorNativePlugin();
  if (plugin) {
    void plugin.setSystemBarTheme({ theme }).catch(() => {});
    return;
  }
  const compat = getLoreweftAndroidCompat();
  if (compat?.setSystemBarTheme) {
    try {
      compat.setSystemBarTheme(theme === "warm", theme === "warm" ? "#f3f1ec" : "#1f2023");
    } catch {
      // Ignore Android bridge errors
    }
  }
}

export async function getAndroidOsFontScale(): Promise<number> {
  const plugin = getCapacitorNativePlugin();
  if (plugin?.getFontScale) {
    try {
      const res = await plugin.getFontScale();
      const val = Number(res?.fontScale);
      if (!Number.isFinite(val) || val <= 0) return 1;
      return Math.max(0.85, Math.min(1.35, val));
    } catch {
      return 1;
    }
  }
  const compat = getLoreweftAndroidCompat();
  if (compat?.getClampedFontScale) {
    try {
      const val = Number(compat.getClampedFontScale());
      if (Number.isFinite(val) && val > 0) {
        return Math.max(0.85, Math.min(1.35, val));
      }
    } catch {
      return 1;
    }
  }
  return 1;
}

export function triggerHaptic(style: "tick" | "confirm" | "warning" = "tick"): void {
  const plugin = getCapacitorNativePlugin();
  if (plugin?.hapticFeedback) {
    void plugin.hapticFeedback({ style }).catch(() => {});
    return;
  }
  const compat = getLoreweftAndroidCompat();
  if (compat?.hapticTick) {
    try {
      compat.hapticTick(style === "confirm" ? "confirm" : style === "warning" ? "context" : "tick");
      return;
    } catch {
      // Fall through to vibrate
    }
  }
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    try {
      navigator.vibrate(style === "confirm" ? 18 : style === "warning" ? [14, 24, 14] : 10);
    } catch {
      // Ignore vibrate blocks
    }
  }
}

export async function checkAndroidNotificationPermission(): Promise<boolean> {
  const plugin = getCapacitorNativePlugin();
  if (!plugin?.hasNotificationPermission) return true;
  try {
    const res = await plugin.hasNotificationPermission();
    return Boolean(res?.granted);
  } catch {
    return false;
  }
}

export async function requestAndroidNotificationPermission(): Promise<void> {
  const plugin = getCapacitorNativePlugin();
  if (!plugin?.requestNotificationPermission) return;
  await plugin.requestNotificationPermission().catch(() => {});
}

export async function checkAndroidExactAlarmPermission(): Promise<boolean> {
  const plugin = getCapacitorNativePlugin();
  if (!plugin?.hasExactAlarmPermission) return true;
  try {
    const res = await plugin.hasExactAlarmPermission();
    return Boolean(res?.granted);
  } catch {
    return false;
  }
}

export async function requestAndroidExactAlarmPermission(): Promise<void> {
  const plugin = getCapacitorNativePlugin();
  if (!plugin?.requestExactAlarmPermission) return;
  await plugin.requestExactAlarmPermission().catch(() => {});
}

export async function checkAndroidOverlayPermission(): Promise<boolean> {
  const plugin = getCapacitorNativePlugin();
  if (!plugin?.hasOverlayPermission) return false;
  try {
    const res = await plugin.hasOverlayPermission();
    return Boolean(res?.granted);
  } catch {
    return false;
  }
}

export async function requestAndroidOverlayPermission(): Promise<void> {
  const plugin = getCapacitorNativePlugin();
  if (!plugin?.requestOverlayPermission) return;
  await plugin.requestOverlayPermission().catch(() => {});
}

export async function openAndroidAppInfoSettings(): Promise<void> {
  const plugin = getCapacitorNativePlugin();
  if (!plugin?.openAppDetailsSettings) return;
  await plugin.openAppDetailsSettings().catch(() => {});
}

export async function checkAndroidBatteryOptimizationExemption(): Promise<boolean> {
  const plugin = getCapacitorNativePlugin();
  if (!plugin?.hasBatteryOptimizationExemption) return true;
  try {
    const res = await plugin.hasBatteryOptimizationExemption();
    return Boolean(res?.granted);
  } catch {
    return false;
  }
}

export async function requestAndroidBatteryOptimizationExemption(): Promise<void> {
  const plugin = getCapacitorNativePlugin();
  if (!plugin?.requestBatteryOptimizationExemption) return;
  await plugin.requestBatteryOptimizationExemption().catch(() => {});
}
