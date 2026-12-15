import { useCallback, useEffect, useState } from "react";
import { isAndroidNative } from "../services/nativeBridge.ts";
import { hasOpenForeignTesseraOverlay } from "./appShortcutPolicy.ts";

export function detectAndroidUi(): boolean {
  if (isAndroidNative()) return true;
  if (typeof window === "undefined") return false;
  if (
    "__TAURI_INTERNALS__" in window &&
    typeof navigator !== "undefined" &&
    /android/i.test(navigator.userAgent)
  ) {
    return true;
  }
  try {
    const params = new URLSearchParams(window.location.search);
    const override = params.get("android-ui");
    if (override === "1") return true;
    if (override === "0") return false;
  } catch {
    // Ignore
  }
  if (typeof window.matchMedia === "function") {
    if (window.matchMedia("(max-width: 768px) and (pointer: coarse)").matches) return true;
    if (window.matchMedia("(max-height: 500px) and (max-width: 960px) and (pointer: coarse)").matches) return true;
    if (window.matchMedia("(max-width: 640px)").matches) return true;
  }
  return false;
}

export function useAndroidUi(hasActiveFocus: boolean, hasZenEditor: boolean, isActive = true) {
  const [androidUi, setAndroidUi] = useState<boolean>(() => detectAndroidUi());
  const [moreSheetOpen, setMoreSheetOpenRaw] = useState(false);
  const [focusSheetOpen, setFocusSheetOpenRaw] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const sync = () => setAndroidUi(detectAndroidUi());
    window.addEventListener("resize", sync);
    const mqNarrow = window.matchMedia?.("(max-width: 640px)");
    const mqCoarse = window.matchMedia?.("(max-width: 768px) and (pointer: coarse)");
    const mqLandscapeCoarse = window.matchMedia?.("(max-height: 500px) and (max-width: 960px) and (pointer: coarse)");
    mqNarrow?.addEventListener?.("change", sync);
    mqCoarse?.addEventListener?.("change", sync);
    mqLandscapeCoarse?.addEventListener?.("change", sync);
    return () => {
      window.removeEventListener("resize", sync);
      mqNarrow?.removeEventListener?.("change", sync);
      mqCoarse?.removeEventListener?.("change", sync);
      mqLandscapeCoarse?.removeEventListener?.("change", sync);
    };
  }, []);

  // Enforce mutual exclusion between More Sheet and Focus Control Sheet
  const setMoreSheetOpen = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    setMoreSheetOpenRaw((prev) => {
      const resolved = typeof next === "function" ? next(prev) : next;
      if (resolved) setFocusSheetOpenRaw(false);
      return resolved;
    });
  }, []);

  const setFocusSheetOpen = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    setFocusSheetOpenRaw((prev) => {
      const resolved = typeof next === "function" ? next(prev) : next;
      if (resolved) setMoreSheetOpenRaw(false);
      return resolved;
    });
  }, []);

  useEffect(() => {
    if (!hasActiveFocus && focusSheetOpen) {
      setFocusSheetOpenRaw(false);
    }
  }, [hasActiveFocus, focusSheetOpen]);

  // Auto-close Android sheets when full-screen Zen Editor opens so back-button and z-index never desync
  useEffect(() => {
    if (hasZenEditor) {
      setMoreSheetOpenRaw(false);
      setFocusSheetOpenRaw(false);
    }
  }, [hasZenEditor]);

  // Allow Escape key to dismiss Android sheets (for hardware keyboards & ?android-ui=1 preview)
  useEffect(() => {
    if (!androidUi || (!focusSheetOpen && (!isActive || !moreSheetOpen))) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (hasOpenForeignTesseraOverlay()) return;
      if (focusSheetOpen) {
        e.stopPropagation();
        setFocusSheetOpenRaw(false);
      } else if (isActive && moreSheetOpen) {
        e.stopPropagation();
        setMoreSheetOpenRaw(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isActive, androidUi, moreSheetOpen, focusSheetOpen]);

  // Trigger a resize event when active focus banner appears/disappears so Excalidraw & canvases refit
  useEffect(() => {
    if (!androidUi || typeof window === "undefined") return;
    const id = window.setTimeout(() => window.dispatchEvent(new Event("resize")), 60);
    return () => window.clearTimeout(id);
  }, [androidUi, hasActiveFocus]);

  return {
    androidUi,
    moreSheetOpen,
    setMoreSheetOpen,
    focusSheetOpen,
    setFocusSheetOpen
  };
}
