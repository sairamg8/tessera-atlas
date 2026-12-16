import { useEffect, type Dispatch, type SetStateAction } from "react";
import { atlasBus } from "@atlas/shared";
import type { AppPreferences, TasksSubView, ViewLens } from "@tessera/core";

/** Lets the Atlas shell drive Tessera's screen and keeps the shell told which one is open. */
export function useAtlasNavigation(prefs: AppPreferences, setPrefs: Dispatch<SetStateAction<AppPreferences>>): void {
  useEffect(() => {
    return atlasBus.on("navigate", (detail) => {
      if (detail?.mode !== "action") return;
      const view = detail.view as ViewLens;
      setPrefs((p) => ({
        ...p,
        view,
        ...(view === "tasks" && detail.sub ? { tasksMode: detail.sub as TasksSubView } : {})
      }));
    });
  }, [setPrefs]);

  const sub = prefs.tasksMode ?? "todos";
  useEffect(() => {
    atlasBus.emit("view-changed", { mode: "action", view: prefs.view, sub });
  }, [prefs.view, sub]);
}
