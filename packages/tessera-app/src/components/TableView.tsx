import { useEffect, useMemo, useRef, useState } from "react";
import type {
  ActiveFocusState,
  BoardTab,
  CardType,
  ClusterZone,
  FocusSession,
  TaskPriority,
  TaskStatus,
  TesseraItem,
  TimeFilter,
  VitalityState,
  Workspace
} from "@tessera/core";
import {
  ALL_WORKSPACES_ID,
  PRIORITY_FOLDERS,
  buildStatusOptions,
  getTimeBucketLabel,
  matchesIsoDate,
  matchesTimeFilter
} from "@tessera/core";
import { DesktopTableRows } from "./DesktopTableRows";
import { MobileTableCards } from "./MobileTableCards";
import { MobileQuickAdd } from "./MobileQuickAdd";
import { TableToolbar, type PriorityFilter, type TableGroupMode } from "./TableToolbar";
import { DesktopQuickAddRow } from "./DesktopQuickAddRow";
import { TablePagination } from "./TablePagination";
import { OverdueCarryoverBanner } from "./OverdueCarryoverBanner";
import { FocusHeatmapCard } from "./FocusHeatmapCard";
import { canStatusAutoStart, getDefaultAutoStartOnCreate } from "../hooks/itemCreationPolicy";
import type { CommitNewItemOptions } from "../hooks/useItemCreation";
import { useLocalDayKey } from "../hooks/useLocalDayKey";

interface TableViewProps {
  items: TesseraItem[];
  allItems?: TesseraItem[];
  sessions?: FocusSession[];
  overdueItems?: TesseraItem[];
  showOverdueBanner?: boolean;
  onRollOverOverdue?: () => void;
  onShowAllTime?: () => void;
  workspaces: Workspace[];
  clusters: ClusterZone[];
  boardTabs: BoardTab[];
  activeWorkspaceId: string;
  timeFilter?: TimeFilter;
  selectedDateIso?: string | null;
  onSelectDate?: (isoDate: string | null) => void;
  priorityFilter?: PriorityFilter;
  onChangePriorityFilter?: (next: PriorityFilter) => void;
  activeFocus: ActiveFocusState | null;
  autoStartNewTasks: boolean;
  onPersistAutoStart?: (next: boolean) => void;
  showFocusActivity?: boolean;
  androidUi?: boolean;
  pageSize: number;
  onChangePageSize: (next: number) => void;
  onRequestCustomPageSize: () => void;
  onCreateInline: (payload: {
    title: string;
    type: CardType;
    status: TaskStatus;
    vitality: VitalityState;
    priority: TaskPriority;
    estimatedMin: number;
    workspaceId: string;
    clusterId: string | null;
    dueDate: string;
    tags: string[];
  }, opts?: CommitNewItemOptions) => TesseraItem;
  onShowToast?: (message: string, opts?: { actionLabel?: string; onAction?: () => void }) => void;
  onOpenModalCreate: () => void;
  onUpdateItem: (id: string, patch: Partial<TesseraItem>) => void;
  onSelectItem: (id: string) => void;
  onStartFocus: (id: string) => void;
}

type SortField = "key" | "priority" | "title" | "status" | "vitality" | "dueDate" | "updatedAt";
const PRIO_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
const STATUS_RANK: Record<string, number> = { todo: 0, inprogress: 1, on_hold: 2, blocked: 3, done: 4 };
const VITALITY_RANK: Record<string, number> = { spark: 0, active: 1, crystallized: 2, patina: 3 };
const PRIO_LABEL_MAP = new Map(PRIORITY_FOLDERS.map((p) => [p.key, p.label]));

export function TableView({
  items,
  allItems,
  sessions = [],
  overdueItems = [],
  showOverdueBanner = false,
  onRollOverOverdue,
  onShowAllTime,
  workspaces,
  clusters,
  boardTabs,
  activeWorkspaceId,
  timeFilter,
  selectedDateIso = null,
  onSelectDate,
  priorityFilter: controlledPriorityFilter,
  onChangePriorityFilter,
  activeFocus,
  autoStartNewTasks,
  onPersistAutoStart,
  showFocusActivity = true,
  androidUi = false,
  pageSize,
  onChangePageSize,
  onRequestCustomPageSize,
  onCreateInline,
  onShowToast,
  onOpenModalCreate,
  onUpdateItem,
  onSelectItem,
  onStartFocus
}: TableViewProps) {
  const todayIso = useLocalDayKey();
  const [search, setSearch] = useState("");
  const [localPriorityFilter, setLocalPriorityFilter] = useState<PriorityFilter>("all");
  const priorityFilter = controlledPriorityFilter ?? localPriorityFilter;
  const setPriorityFilter = (next: PriorityFilter) => {
    setLocalPriorityFilter(next);
    onChangePriorityFilter?.(next);
  };
  const [groupBy, setGroupBy] = useState<TableGroupMode>("none");
  const [sortField, setSortField] = useState<SortField>("priority");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(1);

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

  const safePageSize = Math.min(500, Math.max(1, Number.isFinite(pageSize) ? Math.round(pageSize) : 15));

  useEffect(() => {
    setPage(1);
  }, [activeWorkspaceId, timeFilter, selectedDateIso, priorityFilter, groupBy, sortField, sortDir, safePageSize]);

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

  const statusOptions = useMemo(() => buildStatusOptions(boardTabs), [boardTabs]);
  const statusLabelMap = useMemo(() => new Map(statusOptions.map((o) => [o.key, o.label])), [statusOptions]);

  const wsMap = useMemo(() => new Map(workspaces.map((w) => [w.id, w])), [workspaces]);
  const clMap = useMemo(() => new Map(clusters.map((c) => [c.id, c])), [clusters]);
  const liveItemIds = useMemo(
    () => new Set((allItems ?? items).filter((i) => !i.deletedAt).map((i) => i.id)),
    [allItems, items]
  );

  const getGroupMeta = useMemo(() => {
    return (item: TesseraItem): { key: string; rank: number } => {
      if (groupBy === "priority") {
        const p = item.priority || "medium";
        return { key: PRIO_LABEL_MAP.get(p) ?? "P2 · Normal", rank: PRIO_RANK[p] ?? 2 };
      }
      if (groupBy === "workspace") {
        return { key: wsMap.get(item.workspaceId)?.name ?? "Workspace", rank: 0 };
      }
      if (groupBy === "time") {
        const bucket = getTimeBucketLabel(item.updatedAt || item.createdAt);
        const order = ["Today", "This Week", "Last Week", "This Month", "This Year", "Earlier"];
        return { key: bucket, rank: order.indexOf(bucket) };
      }
      if (groupBy === "status") {
        return { key: statusLabelMap.get(item.status) ?? item.status.toUpperCase(), rank: STATUS_RANK[item.status] ?? 9 };
      }
      if (groupBy === "vitality") {
        return { key: item.vitality.toUpperCase(), rank: VITALITY_RANK[item.vitality] ?? 9 };
      }
      return { key: "", rank: 0 };
    };
  }, [groupBy, statusLabelMap, wsMap, todayIso]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = items.filter((item) => {
      if (priorityFilter !== "all" && (item.priority || "medium") !== priorityFilter) return false;
      if (!q) return true;
      return (
        item.key.toLowerCase().includes(q) ||
        item.title.toLowerCase().includes(q) ||
        item.body.toLowerCase().includes(q) ||
        item.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
    const mul = sortDir === "asc" ? 1 : -1;
    const compareItems = (a: TesseraItem, b: TesseraItem): number => {
      if (sortField === "key") return a.key.localeCompare(b.key, undefined, { numeric: true }) * mul;
      if (sortField === "priority") {
        const diff = (PRIO_RANK[a.priority || "medium"] ?? 2) - (PRIO_RANK[b.priority || "medium"] ?? 2);
        return diff !== 0 ? diff * mul : b.updatedAt - a.updatedAt;
      }
      if (sortField === "title") return a.title.localeCompare(b.title) * mul;
      if (sortField === "status") {
        const diff = (STATUS_RANK[a.status] ?? 9) - (STATUS_RANK[b.status] ?? 9);
        return (diff !== 0 ? diff : a.status.localeCompare(b.status)) * mul;
      }
      if (sortField === "vitality") return ((VITALITY_RANK[a.vitality] ?? 9) - (VITALITY_RANK[b.vitality] ?? 9)) * mul;
      if (sortField === "dueDate") {
        if (!a.dueDate && !b.dueDate) return b.updatedAt - a.updatedAt;
        if (!a.dueDate) return 1;
        if (!b.dueDate) return -1;
        return a.dueDate.localeCompare(b.dueDate) * mul;
      }
      return (a.updatedAt - b.updatedAt) * mul;
    };

    return [...list].sort((a, b) => {
      if (groupBy !== "none") {
        const ga = getGroupMeta(a);
        const gb = getGroupMeta(b);
        if (ga.rank !== gb.rank) return ga.rank - gb.rank;
        const labelDiff = ga.key.localeCompare(gb.key);
        if (labelDiff !== 0) return labelDiff;
      }
      return compareItems(a, b);
    });
  }, [items, priorityFilter, search, sortField, sortDir, groupBy, getGroupMeta]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / safePageSize));
  const safePage = Math.min(totalPages, Math.max(1, page));
  const startIdx = (safePage - 1) * safePageSize;
  const paged = filtered.slice(startIdx, startIdx + safePageSize);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const handleSort = (field: SortField) => {
    if (sortField === field) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortField(field);
      setSortDir(field === "updatedAt" ? "desc" : "asc");
    }
  };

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

    const qLower = search.trim().toLowerCase();
    const hiddenByPriority = priorityFilter !== "all" && priorityFilter !== newPriority;
    const hiddenBySearch =
      qLower.length > 0 &&
      !(
        created.key.toLowerCase().includes(qLower) ||
        created.title.toLowerCase().includes(qLower) ||
        created.body.toLowerCase().includes(qLower) ||
        created.tags.some((t) => t.toLowerCase().includes(qLower))
      );
    const hiddenByDate = selectedDateIso
      ? !matchesIsoDate(created, selectedDateIso)
      : !matchesTimeFilter(created, timeFilter ?? "all");
    if ((hiddenByPriority || hiddenBySearch || hiddenByDate) && onShowToast) {
      onShowToast(`Added ${created.key} (hidden by active filter)`, {
        actionLabel: "Show All",
        onAction: () => {
          setSearch("");
          setPriorityFilter("all");
          onSelectDate?.(null);
          onShowAllTime?.();
        }
      });
    }
    setNewTitle("");
    setNewTags("");
    setNewDueDate(todayIso);
    setAutoStartOverride(null);
  };

  const grouped = useMemo(() => {
    if (groupBy === "none") return [{ label: null as string | null, rows: paged }];
    const map = new Map<string, TesseraItem[]>();
    paged.forEach((item) => {
      const label = getGroupMeta(item).key;
      const arr = map.get(label) ?? [];
      arr.push(item);
      map.set(label, arr);
    });
    return Array.from(map.entries()).map(([label, rows]) => ({ label, rows }));
  }, [groupBy, paged, getGroupMeta]);

  const clearFilters = () => {
    setSearch("");
    setPriorityFilter("all");
    onSelectDate?.(null);
    onShowAllTime?.();
  };

  const isAllWs = activeWorkspaceId === ALL_WORKSPACES_ID;
  const colSpan = isAllWs ? 10 : 9;
  const showHeatmap = showFocusActivity && !androidUi;
  const sortArrow = (field: SortField) => (sortField === field ? (sortDir === "asc" ? "▲" : "▼") : "");
  const ariaSort = (field: SortField): "ascending" | "descending" | "none" =>
    sortField === field ? (sortDir === "asc" ? "ascending" : "descending") : "none";

  return (
    <div className="scroll-view">
      <div className="view-shell">
        <TableToolbar
          search={search}
          setSearch={setSearch}
          setPage={setPage}
          priorityFilter={priorityFilter}
          setPriorityFilter={setPriorityFilter}
          groupBy={groupBy}
          setGroupBy={setGroupBy}
          onOpenModalCreate={onOpenModalCreate}
        />

        {showOverdueBanner && onRollOverOverdue && onShowAllTime && (
          <OverdueCarryoverBanner
            overdueItems={overdueItems}
            onRollOverAll={onRollOverOverdue}
            onShowAllTime={onShowAllTime}
          />
        )}

        {showHeatmap && (
          <FocusHeatmapCard
            sessions={sessions}
            compact
            selectedDateIso={selectedDateIso}
            onSelectDate={onSelectDate}
            onSelectItem={onSelectItem}
            liveItemIds={liveItemIds}
          />
        )}

        <div className="table-card desktop-table-card">
          <table className="jira-table">
            <thead>
              <tr>
                <th aria-sort={ariaSort("key")}><button type="button" className="jira-sort-btn" onClick={() => handleSort("key")}>Key {sortArrow("key")}</button></th>
                {isAllWs && <th>Workspace</th>}
                <th aria-sort={ariaSort("title")}><button type="button" className="jira-sort-btn" onClick={() => handleSort("title")}>Title &amp; Summary {sortArrow("title")}</button></th>
                <th aria-sort={ariaSort("priority")}><button type="button" className="jira-sort-btn" onClick={() => handleSort("priority")}>Priority {sortArrow("priority")}</button></th>
                <th aria-sort={ariaSort("status")}><button type="button" className="jira-sort-btn" onClick={() => handleSort("status")}>Workflow {sortArrow("status")}</button></th>
                <th aria-sort={ariaSort("vitality")}><button type="button" className="jira-sort-btn" onClick={() => handleSort("vitality")}>Vitality {sortArrow("vitality")}</button></th>
                <th>Cluster</th>
                <th>Focus (1 Task)</th>
                <th>Tags</th>
                <th aria-sort={ariaSort("dueDate")}><button type="button" className="jira-sort-btn" onClick={() => handleSort("dueDate")}>Due / Activity {sortArrow("dueDate")}</button></th>
              </tr>
            </thead>
            <tbody>
              <DesktopQuickAddRow
                isAllWs={isAllWs}
                workspaces={workspaces}
                newWsId={newWsId}
                setNewWsId={setNewWsId}
                newTitle={newTitle}
                setNewTitle={setNewTitle}
                newPriority={newPriority}
                setNewPriority={setNewPriority}
                newStatus={newStatus}
                setNewStatus={handleInlineStatusChange}
                newType={newType}
                setNewType={setNewType}
                newEstMin={newEstMin}
                setNewEstMin={setNewEstMin}
                newDueDate={newDueDate}
                setNewDueDate={setNewDueDate}
                todayIso={todayIso}
                newTags={newTags}
                setNewTags={setNewTags}
                autoStart={effectiveAutoStart}
                hasActiveFocus={hasActiveFocus}
                onToggleAutoStart={handleToggleInlineAutoStart}
                statusOptions={statusOptions}
                submitInline={submitInline}
              />

              <DesktopTableRows
                grouped={grouped}
                empty={paged.length === 0}
                colSpan={colSpan}
                isAllWs={isAllWs}
                wsMap={wsMap}
                clMap={clMap}
                statusOptions={statusOptions}
                activeFocus={activeFocus}
                onSelectItem={onSelectItem}
                onUpdateItem={onUpdateItem}
                onStartFocus={onStartFocus}
                onClearFilters={clearFilters}
              />
            </tbody>
          </table>
        </div>

        {/* Mobile Card View (Replaces wide horizontal table on phones <= 768px) */}
        <div className="mobile-table-list">
          <MobileQuickAdd
            isAllWs={isAllWs}
            workspaces={workspaces}
            newWsId={newWsId}
            setNewWsId={setNewWsId}
            newTitle={newTitle}
            setNewTitle={setNewTitle}
            newPriority={newPriority}
            setNewPriority={setNewPriority}
            newDueDate={newDueDate}
            setNewDueDate={setNewDueDate}
            todayIso={todayIso}
            autoStart={effectiveAutoStart}
            hasActiveFocus={hasActiveFocus}
            onToggleAutoStart={handleToggleInlineAutoStart}
            submitInline={submitInline}
          />

          <MobileTableCards
            grouped={grouped}
            empty={paged.length === 0}
            isAllWs={isAllWs}
            wsMap={wsMap}
            statusOptions={statusOptions}
            activeFocus={activeFocus}
            onSelectItem={onSelectItem}
            onUpdateItem={onUpdateItem}
            onStartFocus={onStartFocus}
            onClearFilters={clearFilters}
          />
        </div>

        <TablePagination
          pageSize={pageSize}
          filteredCount={filtered.length}
          startIdx={startIdx}
          pageLength={paged.length}
          safePage={safePage}
          totalPages={totalPages}
          onChangePageSize={onChangePageSize}
          onRequestCustomPageSize={onRequestCustomPageSize}
          setPage={setPage}
        />
      </div>
    </div>
  );
}
