import { useMemo } from "react";
import type { AppPreferences, TesseraSnapshot, TimeFilter } from "@tessera/core";
import {
  ALL_WORKSPACES_ID,
  getOverdueItems,
  getQualifyingSessionIsoDate,
  matchesIsoDate,
  matchesTimeFilter,
  normalizeIsoDate
} from "@tessera/core";
import { useLocalDayKey } from "./useLocalDayKey";

export function useWorkspaceData(snapshot: TesseraSnapshot, prefs: AppPreferences) {
  const dayKey = useLocalDayKey();
  const workspaceItems = useMemo(() => {
    return snapshot.items.filter(
      (i) => !i.deletedAt && (prefs.activeWorkspaceId === ALL_WORKSPACES_ID || i.workspaceId === prefs.activeWorkspaceId)
    );
  }, [snapshot.items, prefs.activeWorkspaceId]);

  const workspaceClusters = useMemo(() => {
    return snapshot.clusters.filter(
      (c) => !c.deletedAt && (prefs.activeWorkspaceId === ALL_WORKSPACES_ID || c.workspaceId === prefs.activeWorkspaceId)
    );
  }, [snapshot.clusters, prefs.activeWorkspaceId]);

  const workspaceSessions = useMemo(() => {
    return snapshot.sessions.filter(
      (s) => !s.deletedAt && (prefs.activeWorkspaceId === ALL_WORKSPACES_ID || s.workspaceId === prefs.activeWorkspaceId)
    );
  }, [snapshot.sessions, prefs.activeWorkspaceId]);

  const overdueItems = useMemo(() => getOverdueItems(workspaceItems), [workspaceItems, dayKey]);

  const activeDateIso =
    prefs.view === "table" || prefs.view === "board" || prefs.view === "river" || prefs.view === "constellation"
      ? normalizeIsoDate(prefs.selectedDateIso, dayKey)
      : null;

  const dateSessionItemIds = useMemo(() => {
    if (!activeDateIso) return null;
    const ids = new Set<string>();
    for (const s of workspaceSessions) {
      if (getQualifyingSessionIsoDate(s) === activeDateIso) {
        ids.add(s.itemId);
      }
    }
    return ids;
  }, [workspaceSessions, activeDateIso]);

  const filteredItems = useMemo(() => {
    if (prefs.view === "todos") {
      return workspaceItems;
    }
    if (activeDateIso) {
      return workspaceItems.filter((item) => matchesIsoDate(item, activeDateIso, dateSessionItemIds ?? undefined));
    }
    const tf: TimeFilter =
      prefs.view === "desk"
        ? prefs.deskTimeFilter
        : prefs.view === "river"
        ? "all"
        : prefs.timeFilter;
    return workspaceItems.filter((item) => {
      if (prefs.view === "desk" && prefs.vitalityFilter !== "all" && item.vitality !== prefs.vitalityFilter) return false;
      if (!matchesTimeFilter(item, tf)) return false;
      return true;
    });
  }, [workspaceItems, prefs.view, prefs.deskTimeFilter, prefs.timeFilter, prefs.vitalityFilter, activeDateIso, dateSessionItemIds, dayKey]);

  return { workspaceItems, workspaceClusters, workspaceSessions, overdueItems, filteredItems, activeDateIso };
}
