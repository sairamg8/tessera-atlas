import { useEffect, useState } from "react";
import { isAndroidTauriRuntime } from "../../lib/nativeVault";

function detectTouchOrCoarseDevice(): boolean {
  if (isAndroidTauriRuntime()) return true;
  if (typeof window === "undefined") return false;
  if (typeof window.matchMedia === "function") {
    if (
      window.matchMedia("(pointer: coarse)").matches ||
      window.matchMedia("(hover: none)").matches ||
      window.matchMedia("(max-width: 900px)").matches
    ) {
      return true;
    }
  }
  return window.innerWidth <= 900;
}

export function useTouchDragDisabled(): boolean {
  const [disabled, setDisabled] = useState<boolean>(() => detectTouchOrCoarseDevice());

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const queries = [
      window.matchMedia("(pointer: coarse)"),
      window.matchMedia("(hover: none)"),
      window.matchMedia("(max-width: 900px)"),
    ];
    const sync = () => setDisabled(detectTouchOrCoarseDevice());
    sync();
    for (const mq of queries) {
      mq.addEventListener("change", sync);
    }
    return () => {
      for (const mq of queries) {
        mq.removeEventListener("change", sync);
      }
    };
  }, []);

  return disabled;
}
