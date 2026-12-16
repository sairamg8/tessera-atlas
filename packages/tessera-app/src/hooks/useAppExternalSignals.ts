import { useEffect } from "react";
import { atlasBus } from "@atlas/shared";
import {
  getAndroidOsFontScale,
  syncAndroidMediaStorage,
} from "../services/storage";
import type { PersistenceCtx } from "./persistenceCtx";

export function useAppExternalSignals(ctx: PersistenceCtx) {
  const { prefs, setPrefs, showToast } = ctx;
  // Surface native storage write failures (retries already exhausted) instead of failing silently
  useEffect(() => {
    const onSaveError = (e: Event) => {
      const kind = (e as CustomEvent<{ kind?: string }>).detail?.kind ?? "data";
      showToast(`Couldn't save your ${kind} to device storage — export a JSON backup!`);
    };
    window.addEventListener("tessera:save-error", onSaveError);
    return () => window.removeEventListener("tessera:save-error", onSaveError);
  }, [showToast]);

  // Listen for unified Atlas theme, Focus Activity, and Daily Carry-Forward changes from Global Settings
  useEffect(() => {
    const offTheme = atlasBus.on("theme-sync", (detail) => {
      if (!detail || detail.source === "tessera") return;
      const nextTheme = detail.dark ? "obsidian" : "warm";
      setPrefs((prev) => (prev.theme === nextTheme ? prev : { ...prev, theme: nextTheme }));
    });
    const offFocusAct = atlasBus.on("focus-activity-setting-changed", ({ showOnTable }) => {
      setPrefs((prev) => (prev.showTableFocusActivity === showOnTable ? prev : { ...prev, showTableFocusActivity: showOnTable }));
    });
    const offCarry = atlasBus.on("todos-carryover-setting-changed", ({ enabled }) => {
      setPrefs((prev) => (prev.autoCarryForwardTodos === enabled ? prev : { ...prev, autoCarryForwardTodos: enabled }));
    });
    return () => {
      offTheme();
      offFocusAct();
      offCarry();
    };
  }, [setPrefs]);

  useEffect(() => {
    void syncAndroidMediaStorage(prefs.mediaSettings);
  }, [
    prefs.mediaSettings?.storageFolderName,
    prefs.mediaSettings?.hideFromGallery,
    prefs.mediaSettings?.useDedicatedStorage
  ]);

  useEffect(() => {
    let active = true;
    const applyScale = (scale: number) => {
      if (!active || !Number.isFinite(scale) || scale <= 0) return;
      const scopeTargets = document.querySelectorAll<HTMLElement>(".atlas-scope-tessera");
      if (scopeTargets.length > 0) {
        scopeTargets.forEach((el) => el.style.setProperty("--os-font-scale", scale.toFixed(3)));
      } else {
        document.documentElement.style.setProperty("--os-font-scale", scale.toFixed(3));
      }
    };
    const syncOsScale = async () => {
      const scale = await getAndroidOsFontScale();
      applyScale(scale);
    };
    void syncOsScale();
    const w = window as unknown as { __tesseraOnOsFontScale?: (scale: number) => void };
    const prevHandler = w.__tesseraOnOsFontScale;
    w.__tesseraOnOsFontScale = (scale: number) => {
      prevHandler?.(scale);
      applyScale(scale);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void syncOsScale();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      if (w.__tesseraOnOsFontScale) {
        w.__tesseraOnOsFontScale = prevHandler;
      }
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
}
