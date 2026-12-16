import { useEffect } from "react";
import { atlasBus } from "@atlas/shared";
import { useVaultStore } from "../store/useVaultStore";

type VaultMode = ReturnType<typeof useVaultStore.getState>["activeMode"];

/** Lets the Atlas shell drive Loreweft's screen and keeps the shell told which one is open. */
export function useAtlasNavigation(): void {
  const activeMode = useVaultStore((s) => s.activeMode);

  useEffect(() => {
    return atlasBus.on("navigate", (detail) => {
      if (detail?.mode !== "knowledge") return;
      useVaultStore.getState().setMode(detail.view as VaultMode);
    });
  }, []);

  useEffect(() => {
    atlasBus.emit("view-changed", { mode: "knowledge", view: activeMode });
  }, [activeMode]);
}
