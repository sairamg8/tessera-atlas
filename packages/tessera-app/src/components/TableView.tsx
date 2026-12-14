import { useEffect, useMemo, useState } from "react";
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
  buildStatusOptions,
  getTimeBucketLabel
} from "@tessera/core";
import { DesktopTableRows } from "./DesktopTableRows";
import { MobileTableCards } from "./MobileTableCards";
import { MobileQuickAdd } from "./MobileQuickAdd";
import { TableToolbar } from "./TableToolbar";
import { DesktopQuickAddRow } from "./DesktopQuickAddRow";
import { TablePagination } from "./TablePagination";
import { OverdueCarryoverBanner } from "./OverdueCarryoverBanner";
import { FocusHeatmapCard } from "./FocusHeatmapCard";
import { canStatusAutoStart, getDefaultAutoStartOnCreate } from "../hooks/itemCreationPolicy";
import type { CommitNewItemOptions } from "../hooks/useItemCreation";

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
  activeFocus: ActiveFocusState | null;
  autoStartNewTasks: boolean;
  showFocusActivity?: boolean;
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
    tags: string[];
  }, opts?: CommitNewItemOptions) => void;
  onOpenModalCreate: () => void;
  onUpdateItem: (id: string, patch: Partial<TesseraItem>) => void;
  onSelectItem: (id: string) => void;
  onStartFocus: (id: string) => void;
}

type SortField = "key" | "title" | "status" | "vitality" | "updatedAt";
type GroupMode = "none" | "workspace" | "time" | "status" | "vitality";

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
  activeFocus,
  autoStartNewTasks,
  showFocusActivity = true,
  pageSize,
  onChangePageSize,
  onRequestCustomPageSize,
  onCreateInline,
  onOpenModalCreate,
  onUpdateItem,
  onSelectItem,
  onStartFocus
}: TableViewProps) {
  const [search, setSearch] = useState("");
  const [groupBy, setGroupBy] = useState<GroupMode>("none");
  const [sortField, setSortField] = useState<SortField>("updatedAt");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(1);

  const [newTitle, setNewTitle] = useState("");
  const [newType, setNewType] = useState<CardType>("note");
  const [newStatus, setNewStatus] = useState<TaskStatus>("todo");
  const [newEstMin, setNewEstMin] = useState(25);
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

  // Reset pagination when workspace, time filter, date filter, grouping, sorting, or page size changes
  useEffect(() => {
    setPage(1);
  }, [activeWorkspaceId, timeFilter, selectedDateIso, groupBy, sortField, sortDir, safePageSize]);

  // Sync default inline workspace when active workspace or workspace list changes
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

  const wsMap = useMemo(() => new Map(workspaces.map((w) => [w.id, w])), [workspaces]);
  const clMap = useMemo(() => new Map(clusters.map((c) => [c.id, c])), [clusters]);
  const liveItemIds = useMemo(
    () => new Set((allItems ?? items).filter((i) => !i.deletedAt).map((i) => i.id)),
    [allItems, items]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = items.filter((item) => {
      if (!q) return true;
      return (
        item.key.toLowerCase().includes(q) ||
        item.title.toLowerCase().includes(q) ||
        item.body.toLowerCase().includes(q) ||
        item.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
    const mul = sortDir === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sortField === "key") return a.key.localeCompare(b.key, undefined, { numeric: true }) * mul;
      if (sortField === "title") return a.title.localeCompare(b.title) * mul;
      if (sortField === "status") return a.status.localeCompare(b.status) * mul;
      if (sortField === "vitality") return a.vitality.localeCompare(b.vitality) * mul;
      return (a.updatedAt - b.updatedAt) * mul;
    });
  }, [items, search, sortField, sortDir]);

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
  };

  const submitInline = () => {
    const title = newTitle.trim();
    if (!title) return;
    const targetWs = activeWorkspaceId === ALL_WORKSPACES_ID ? newWsId : activeWorkspaceId;
    onCreateInline({
      title,
      type: newType,
      status: newStatus,
      vitality: "spark",
      priority: "medium",
      estimatedMin: Math.min(480, Math.max(1, newEstMin || 25)),
      workspaceId: targetWs,
      clusterId: null,
      tags: newTags
        .split(/[\s,]+/)
        .map((s) => s.trim().replace(/^#/, ""))
        .filter(Boolean)
    }, { autoStart: effectiveAutoStart });
    setNewTitle("");
    setNewTags("");
    setAutoStartOverride(null);
  };

  const grouped = useMemo(() => {
    if (groupBy === "none") return [{ label: null as string | null, rows: paged }];
    const map = new Map<string, TesseraItem[]>();
    paged.forEach((item) => {
      let label = "Other";
      if (groupBy === "workspace") label = wsMap.get(item.workspaceId)?.name ?? "Workspace";
      else if (groupBy === "time") label = getTimeBucketLabel(item.updatedAt || item.createdAt);
      else if (groupBy === "status") label = item.status.toUpperCase();
      else if (groupBy === "vitality") label = item.vitality.toUpperCase();
      const arr = map.get(label) ?? [];
      arr.push(item);
      map.set(label, arr);
    });
    return Array.from(map.entries()).map(([label, rows]) => ({ label, rows }));
  }, [groupBy, paged, wsMap]);

  const isAllWs = activeWorkspaceId === ALL_WORKSPACES_ID;
  const colSpan = isAllWs ? 9 : 8;

  return (
    <div className="scroll-view">
      <div className="view-shell">
        <TableToolbar
          search={search}
          setSearch={setSearch}
          setPage={setPage}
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

        {showFocusActivity && (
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
                <th onClick={() => handleSort("key")}>Key {sortField === "key" ? (sortDir === "asc" ? "▲" : "▼") : ""}</th>
                {isAllWs && <th>Workspace</th>}
                <th onClick={() => handleSort("title")}>Title &amp; Summary {sortField === "title" ? (sortDir === "asc" ? "▲" : "▼") : ""}</th>
                <th onClick={() => handleSort("status")}>Workflow {sortField === "status" ? (sortDir === "asc" ? "▲" : "▼") : ""}</th>
                <th onClick={() => handleSort("vitality")}>Vitality {sortField === "vitality" ? (sortDir === "asc" ? "▲" : "▼") : ""}</th>
                <th>Cluster</th>
                <th>Focus (1 Task)</th>
                <th>Tags</th>
                <th onClick={() => handleSort("updatedAt")}>Timeframe {sortField === "updatedAt" ? (sortDir === "asc" ? "▲" : "▼") : ""}</th>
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
                newStatus={newStatus}
                setNewStatus={handleInlineStatusChange}
                newType={newType}
                setNewType={setNewType}
                newEstMin={newEstMin}
                setNewEstMin={setNewEstMin}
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
