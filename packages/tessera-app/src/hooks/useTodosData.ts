import { useMemo } from "react";
import type { TaskPriority, TesseraItem, Tether } from "@tessera/core";
import { PRIORITY_FOLDERS } from "@tessera/core";
import type { TodoScope } from "../components/todosViewTypes";

interface Args {
  items: TesseraItem[];
  tethers: Tether[];
  todayIso: string;
  scope: TodoScope;
  search: string;
  priorityFilter: TaskPriority | "all";
  expandedPlanning: boolean;
}

/** Derived lists for the Todos view: counts, scope-filtered items, tether chains and priority folders. */
export function useTodosData({ items, tethers, todayIso, scope, search, priorityFilter, expandedPlanning }: Args) {
  const counts = useMemo(() => {
    const live = items.filter((it) => !it.deletedAt);
    const todayOpen = live.filter((it) => it.dueDate === todayIso && it.status !== "done");
    return {
      today: live.filter((it) => it.dueDate === todayIso).length,
      openToday: todayOpen.length,
      carriedToday: todayOpen.filter((it) => Boolean(it.carriedFromDate)).length,
      upcoming: live.filter((it) => it.status !== "done" && Boolean(it.dueDate && it.dueDate > todayIso)).length,
      open: live.filter((it) => it.status !== "done").length,
      done: live.filter((it) => it.status === "done").length
    };
  }, [items, todayIso]);

  const scopedItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (item.deletedAt) return false;
      if (scope === "today") {
        if (item.dueDate !== todayIso) return false;
      } else if (scope === "upcoming") {
        if (item.status === "done" || !item.dueDate || item.dueDate <= todayIso) return false;
      } else if (scope === "open") {
        if (item.status === "done") return false;
      } else if (scope === "done") {
        if (item.status !== "done") return false;
      }
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.key.toLowerCase().includes(q) ||
        item.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [items, scope, search, todayIso]);

  const scopeTabs: Array<{ id: TodoScope; label: string; count: number }> = [
    { id: "today", label: "Today", count: counts.today },
    { id: "upcoming", label: "Upcoming", count: counts.upcoming },
    { id: "open", label: "All Open", count: counts.open },
    { id: "done", label: "Done", count: counts.done }
  ];

  const { blockedByMap, nextInChainMap } = useMemo(() => {
    const blocked = new Map<string, TesseraItem[]>();
    const nextMap = new Map<string, TesseraItem[]>();
    if (!expandedPlanning || tethers.length === 0) {
      return { blockedByMap: blocked, nextInChainMap: nextMap };
    }
    const byId = new Map(items.filter((i) => !i.deletedAt).map((i) => [i.id, i]));
    for (const t of tethers) {
      if (t.deletedAt) continue;
      const fromItem = byId.get(t.from);
      const toItem = byId.get(t.to);
      if (!fromItem || !toItem) continue;
      if (fromItem.status !== "done") {
        const list = blocked.get(toItem.id) ?? [];
        list.push(fromItem);
        blocked.set(toItem.id, list);
      }
      if (toItem.status !== "done") {
        const nextList = nextMap.get(fromItem.id) ?? [];
        nextList.push(toItem);
        nextMap.set(fromItem.id, nextList);
      }
    }
    return { blockedByMap: blocked, nextInChainMap: nextMap };
  }, [expandedPlanning, tethers, items]);

  const nonEmptyFolders = useMemo(() => {
    return PRIORITY_FOLDERS.filter((folder) => priorityFilter === "all" || folder.key === priorityFilter)
      .map((folder) => {
        const folderItems = scopedItems
          .filter((it) => (it.priority || "medium") === folder.key)
          .sort((a, b) => {
            const aDone = a.status === "done" ? 1 : 0;
            const bDone = b.status === "done" ? 1 : 0;
            if (aDone !== bDone) return aDone - bDone;
            return b.updatedAt - a.updatedAt;
          });
        return { folder, folderItems };
      })
      .filter((entry) => entry.folderItems.length > 0);
  }, [scopedItems, priorityFilter]);

  return { counts, scopedItems, scopeTabs, blockedByMap, nextInChainMap, nonEmptyFolders };
}
