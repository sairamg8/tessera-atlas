import { useEffect, useRef, useState } from "react";
import type { ActiveFocusState, CardType, TaskPriority, TaskStatus, TimeFilter, Workspace } from "@tessera/core";
import { ALL_WORKSPACES_ID, matchesIsoDate, matchesTimeFilter } from "@tessera/core";
import type { PriorityFilter } from "../components/TableToolbar";
import type { TableViewProps } from "../components/tableViewTypes";
import { canStatusAutoStart, getDefaultAutoStartOnCreate } from "./itemCreationPolicy";

interface Args {
  activeWorkspaceId: string;
  workspaces: Workspace[];
  todayIso: string;
  activeFocus: ActiveFocusState | null;
  autoStartNewTasks: boolean;
  onPersistAutoStart?: (next: boolean) => void;
  onCreateInline: TableViewProps["onCreateInline"];
  onShowToast?: TableViewProps["onShowToast"];
  filters: { search: string; priorityFilter: PriorityFilter; selectedDateIso?: string | null; timeFilter?: TimeFilter };
  clearFilters: () => void;
}

/** State and handlers for the inline "quick add" row/card at the top of the task table. */
export function useInlineQuickAdd({
  activeWorkspaceId,
  workspaces,
  todayIso,
  activeFocus,
  autoStartNewTasks,
  onPersistAutoStart,
  onCreateInline,
  onShowToast,
  filters,
  clearFilters
}: Args) {
  const [newTitle, setNewTitle] = useState("");
  const [newType, setNewType] = useState<CardType>("note");
  const [newPriority, setNewPriority] = useState<TaskPriority>("medium");
  const [newStatus, setNewStatus] = useState<TaskStatus>("todo");
  const [newEstMin, setNewEstMin] = useState(25);
  const [newDueDate, setNewDueDate] = useState(todayIso);
  const prevTodayIsoRef = useRef(todayIso);
  useEffect(() => {
    const prevToday = prevTodayIsoRef.current;
    if (prevToday !== todayIso) {
      prevTodayIsoRef.current = todayIso;
      setNewDueDate((cur) => (cur === prevToday ? todayIso : cur));
    }
  }, [todayIso]);
  const [newWsId, setNewWsId] = useState(
    activeWorkspaceId === ALL_WORKSPACES_ID ? (workspaces.find((w) => !w.deletedAt)?.id ?? "ws_personal") : activeWorkspaceId
  );
  const [newTags, setNewTags] = useState("");
  const [autoStartOverride, setAutoStartOverride] = useState<boolean | null>(null);
  const hasActiveFocus = Boolean(activeFocus);
  const effectiveAutoStart =
    autoStartOverride !== null
      ? autoStartOverride
      : getDefaultAutoStartOnCreate({
          autoStartPref: autoStartNewTasks,
          hasActiveFocus,
          status: newStatus
        });

  useEffect(() => {
    if (activeWorkspaceId !== ALL_WORKSPACES_ID) {
      setNewWsId(activeWorkspaceId);
    } else {
      setNewWsId((cur) =>
        workspaces.some((w) => !w.deletedAt && w.id === cur)
          ? cur
          : (workspaces.find((w) => !w.deletedAt)?.id ?? "ws_eng")
      );
    }
  }, [activeWorkspaceId, workspaces]);

  const handleInlineStatusChange = (status: TaskStatus) => {
    setNewStatus(status);
    if (!canStatusAutoStart(status)) {
      setAutoStartOverride(false);
    }
  };

  const handleToggleInlineAutoStart = () => {
    const next = !effectiveAutoStart;
    if (next && !canStatusAutoStart(newStatus)) {
      setNewStatus("inprogress");
    }
    setAutoStartOverride(next);
    onPersistAutoStart?.(next);
  };

  const submitInline = () => {
    const title = newTitle.trim();
    if (!title) return;
    const targetWs = activeWorkspaceId === ALL_WORKSPACES_ID ? newWsId : activeWorkspaceId;
    const chosenDue = newDueDate >= todayIso ? newDueDate : todayIso;
    const created = onCreateInline({
      title,
      type: newType,
      status: newStatus,
      vitality: "spark",
      priority: newPriority,
      estimatedMin: Math.min(480, Math.max(1, newEstMin || 25)),
      workspaceId: targetWs,
      clusterId: null,
      dueDate: chosenDue,
      tags: newTags
        .split(/[\s,]+/)
        .map((s) => s.trim().replace(/^#/, ""))
        .filter(Boolean)
    }, { autoStart: effectiveAutoStart });

    const qLower = filters.search.trim().toLowerCase();
    const hiddenByPriority = filters.priorityFilter !== "all" && filters.priorityFilter !== newPriority;
    const hiddenBySearch =
      qLower.length > 0 &&
      !(
        created.key.toLowerCase().includes(qLower) ||
        created.title.toLowerCase().includes(qLower) ||
        created.body.toLowerCase().includes(qLower) ||
        created.tags.some((t) => t.toLowerCase().includes(qLower))
      );
    const hiddenByDate = filters.selectedDateIso
      ? !matchesIsoDate(created, filters.selectedDateIso)
      : !matchesTimeFilter(created, filters.timeFilter ?? "all");
    if ((hiddenByPriority || hiddenBySearch || hiddenByDate) && onShowToast) {
      onShowToast(`Added ${created.key} (hidden by active filter)`, {
        actionLabel: "Show All",
        onAction: clearFilters
      });
    }
    setNewTitle("");
    setNewTags("");
    setNewDueDate(todayIso);
    setAutoStartOverride(null);
  };

  return {
    newTitle, setNewTitle, newType, setNewType, newPriority, setNewPriority, newStatus,
    newEstMin, setNewEstMin, newDueDate, setNewDueDate, newWsId, setNewWsId, newTags, setNewTags,
    effectiveAutoStart, handleInlineStatusChange, handleToggleInlineAutoStart, submitInline
  };
}
