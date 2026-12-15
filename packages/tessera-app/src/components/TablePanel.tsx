import type { Dispatch, SetStateAction } from "react";
import { normalizeIsoDate, type ActiveFocusState, type AppPreferences, type BoardTab, type ClusterZone, type FocusSession, type TesseraItem, type TesseraSnapshot } from "@tessera/core";
import { TableView } from "../components/TableView";
import { useLocalDayKey } from "../hooks/useLocalDayKey";
import type { DialogConfig, DialogResult } from "../components/modalTypes";
import type { CommitNewItemOptions, ItemDraftInput } from "../hooks/useItemCreation";

interface TablePanelProps {
  prefs: AppPreferences;
  setPrefs: Dispatch<SetStateAction<AppPreferences>>;
  snapshot: TesseraSnapshot;
  filteredItems: TesseraItem[];
  workspaceSessions: FocusSession[];
  overdueItems: TesseraItem[];
  workspaceClusters: ClusterZone[];
  boardTabs: BoardTab[];
  activeFocus: ActiveFocusState | null;
  androidUi?: boolean;
  askDialog: (config: DialogConfig) => Promise<DialogResult | null>;
  commitNewItem: (partial: ItemDraftInput, opts?: CommitNewItemOptions) => TesseraItem;
  showToast: (message: string, opts?: { durationMs?: number; actionLabel?: string; onAction?: () => void }) => void;
  openNewDraftInZen: (partial?: Partial<ItemDraftInput>) => Promise<void>;
  applyItemUpdateWithWip: (id: string, patch: Partial<TesseraItem>) => void;
  openItemInZen: (id: string) => Promise<void>;
  handleStartFocus: (item: string | TesseraItem) => Promise<void>;
  handleRollOverOverdue: () => void;
}

export function TablePanel({
  prefs, setPrefs, snapshot, filteredItems, workspaceSessions, overdueItems, workspaceClusters, boardTabs, activeFocus, androidUi = false,
  askDialog, commitNewItem, showToast, openNewDraftInZen, applyItemUpdateWithWip,
  openItemInZen, handleStartFocus, handleRollOverOverdue
}: TablePanelProps) {
  const dayKey = useLocalDayKey();
  const activeDateIso = normalizeIsoDate(prefs.selectedDateIso, dayKey);
  return (
          <TableView
            items={filteredItems}
            allItems={snapshot.items}
            sessions={workspaceSessions}
            overdueItems={overdueItems}
            showOverdueBanner={!activeDateIso && prefs.timeFilter === "today" && overdueItems.length > 0}
            onRollOverOverdue={handleRollOverOverdue}
            onShowAllTime={() => setPrefs((p) => ({ ...p, timeFilter: "all", selectedDateIso: null }))}
            workspaces={snapshot.workspaces}
            clusters={workspaceClusters}
            boardTabs={boardTabs}
            activeWorkspaceId={prefs.activeWorkspaceId}
            timeFilter={prefs.timeFilter}
            selectedDateIso={activeDateIso}
            onSelectDate={(iso) => setPrefs((p) => ({ ...p, selectedDateIso: iso }))}
            priorityFilter={prefs.priorityFilter ?? "all"}
            onChangePriorityFilter={(pf) => setPrefs((p) => ({ ...p, priorityFilter: pf }))}
            activeFocus={activeFocus}
            autoStartNewTasks={prefs.autoStartNewTasks === true}
            onPersistAutoStart={(next) => setPrefs((p) => ({ ...p, autoStartNewTasks: next }))}
            showFocusActivity={prefs.showTableFocusActivity !== false}
            androidUi={androidUi}
            pageSize={prefs.tablePageSize}
            onChangePageSize={(next) => setPrefs((p) => ({ ...p, tablePageSize: next }))}
            onRequestCustomPageSize={async () => {
              const res = await askDialog({
                title: "Custom Rows Per Page",
                message: "Enter number of rows to display (1–500):",
                hasInput: true,
                inputType: "number",
                inputMin: 1,
                inputMax: 500,
                defaultValue: String(prefs.tablePageSize),
                confirmText: "Apply"
              });
              if (res?.value !== undefined) {
                const parsed = parseInt(res.value, 10);
                const n = Number.isFinite(parsed) ? Math.min(500, Math.max(1, parsed)) : 15;
                setPrefs((p) => ({ ...p, tablePageSize: n }));
              }
            }}
            onCreateInline={(payload, opts) => {
              const created = commitNewItem(payload, opts);
              showToast(`Added ${created.key}`);
              return created;
            }}
            onShowToast={showToast}
            onOpenModalCreate={() => void openNewDraftInZen({ status: "todo", vitality: "spark" })}
            onUpdateItem={applyItemUpdateWithWip}
            onSelectItem={(id) => void openItemInZen(id)}
            onStartFocus={(id) => void handleStartFocus(id)}
          />
  );
}
