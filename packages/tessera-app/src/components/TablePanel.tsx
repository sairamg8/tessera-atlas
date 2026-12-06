import type { Dispatch, SetStateAction } from "react";
import type { ActiveFocusState, AppPreferences, BoardTab, ClusterZone, FocusSession, TesseraItem, TesseraSnapshot } from "@tessera/core";
import { TableView } from "../components/TableView";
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
  askDialog: (config: DialogConfig) => Promise<DialogResult | null>;
  commitNewItem: (partial: ItemDraftInput, opts?: CommitNewItemOptions) => TesseraItem;
  showToast: (message: string) => void;
  openNewDraftInZen: (partial?: Partial<ItemDraftInput>) => Promise<void>;
  applyItemUpdateWithWip: (id: string, patch: Partial<TesseraItem>) => void;
  openItemInZen: (id: string) => Promise<void>;
  handleStartFocus: (item: string | TesseraItem) => Promise<void>;
  handleRollOverOverdue: () => void;
}

export function TablePanel({
  prefs, setPrefs, snapshot, filteredItems, workspaceSessions, overdueItems, workspaceClusters, boardTabs, activeFocus,
  askDialog, commitNewItem, showToast, openNewDraftInZen, applyItemUpdateWithWip,
  openItemInZen, handleStartFocus, handleRollOverOverdue
}: TablePanelProps) {
  return (
    <>
        {prefs.view === "table" && (
          <TableView
            items={filteredItems}
            sessions={workspaceSessions}
            overdueItems={overdueItems}
            showOverdueBanner={prefs.timeFilter === "today" && overdueItems.length > 0}
            onRollOverOverdue={handleRollOverOverdue}
            onShowAllTime={() => setPrefs((p) => ({ ...p, timeFilter: "all" }))}
            workspaces={snapshot.workspaces}
            clusters={workspaceClusters}
            boardTabs={boardTabs}
            activeWorkspaceId={prefs.activeWorkspaceId}
            timeFilter={prefs.timeFilter}
            selectedDateIso={prefs.selectedDateIso ?? null}
            onSelectDate={(iso) => setPrefs((p) => ({ ...p, selectedDateIso: iso }))}
            activeFocus={activeFocus}
            autoStartNewTasks={prefs.autoStartNewTasks !== false}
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
              commitNewItem(payload, opts);
              showToast("Added row to Table");
            }}
            onOpenModalCreate={() => void openNewDraftInZen({ status: "todo", vitality: "spark" })}
            onUpdateItem={applyItemUpdateWithWip}
            onSelectItem={(id) => void openItemInZen(id)}
            onStartFocus={(id) => void handleStartFocus(id)}
          />
        )}
    </>
  );
}
