import { useEffect, useMemo, useState } from "react";
import type { TesseraItem } from "@tessera/core";
import { ALL_WORKSPACES_ID, buildStatusOptions } from "@tessera/core";
import { DesktopTableRows } from "./DesktopTableRows";
import { useInlineQuickAdd } from "../hooks/useInlineQuickAdd";
import type { TableViewProps } from "./tableViewTypes";
import { filterAndSortItems, makeGroupMeta, type SortField } from "./tableSorting";
import { MobileTableCards } from "./MobileTableCards";
import { MobileQuickAdd } from "./MobileQuickAdd";
import { TableToolbar, type PriorityFilter, type TableGroupMode } from "./TableToolbar";
import { DesktopQuickAddRow } from "./DesktopQuickAddRow";
import { TablePagination } from "./TablePagination";
import { OverdueCarryoverBanner } from "./OverdueCarryoverBanner";
import { FocusHeatmapCard } from "./FocusHeatmapCard";
import { useLocalDayKey } from "../hooks/useLocalDayKey";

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

  const clearFilters = () => {
    setSearch("");
    setPriorityFilter("all");
    onSelectDate?.(null);
    onShowAllTime?.();
  };

  const {
    newTitle, setNewTitle, newType, setNewType, newPriority, setNewPriority, newStatus,
    newEstMin, setNewEstMin, newDueDate, setNewDueDate, newWsId, setNewWsId, newTags, setNewTags,
    effectiveAutoStart, handleInlineStatusChange, handleToggleInlineAutoStart, submitInline
  } = useInlineQuickAdd({
    activeWorkspaceId,
    workspaces,
    todayIso,
    activeFocus,
    autoStartNewTasks,
    onPersistAutoStart,
    onCreateInline,
    onShowToast,
    filters: { search, priorityFilter, selectedDateIso, timeFilter },
    clearFilters
  });

  const hasActiveFocus = Boolean(activeFocus);
  const safePageSize = Math.min(500, Math.max(1, Number.isFinite(pageSize) ? Math.round(pageSize) : 15));

  useEffect(() => {
    setPage(1);
  }, [activeWorkspaceId, timeFilter, selectedDateIso, priorityFilter, groupBy, sortField, sortDir, safePageSize]);

  const statusOptions = useMemo(() => buildStatusOptions(boardTabs), [boardTabs]);
  const statusLabelMap = useMemo(() => new Map(statusOptions.map((o) => [o.key, o.label])), [statusOptions]);

  const wsMap = useMemo(() => new Map(workspaces.map((w) => [w.id, w])), [workspaces]);
  const clMap = useMemo(() => new Map(clusters.map((c) => [c.id, c])), [clusters]);
  const liveItemIds = useMemo(
    () => new Set((allItems ?? items).filter((i) => !i.deletedAt).map((i) => i.id)),
    [allItems, items]
  );

  const getGroupMeta = useMemo(
    () => makeGroupMeta(groupBy, statusLabelMap, wsMap),
    [groupBy, statusLabelMap, wsMap, todayIso]
  );

  const filtered = useMemo(
    () => filterAndSortItems(items, { search, priorityFilter, sortField, sortDir, groupBy, getGroupMeta }),
    [items, priorityFilter, search, sortField, sortDir, groupBy, getGroupMeta]
  );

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
