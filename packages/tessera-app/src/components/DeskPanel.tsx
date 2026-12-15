import type { Dispatch, SetStateAction } from "react";
import type {
  ActiveFocusState, AppPreferences, ClusterZone, DeskTab, TesseraItem,
  TesseraSnapshot, Tether
} from "@tessera/core";
import { ALL_WORKSPACES_ID } from "@tessera/core";
import { DeskView } from "../components/DeskView";
import { createLocalId } from "../services/createLocalId";
import type { DialogConfig, DialogResult } from "../components/modalTypes";
import type { ItemDraftInput } from "../hooks/useItemCreation";

interface DeskPanelProps {
  prefs: AppPreferences;
  setPrefs: Dispatch<SetStateAction<AppPreferences>>;
  snapshot: TesseraSnapshot;
  filteredItems: TesseraItem[];
  workspaceItems: TesseraItem[];
  overdueItems: TesseraItem[];
  workspaceClusters: ClusterZone[];
  deskTabs: DeskTab[];
  activeFocus: ActiveFocusState | null;
  zenTarget: { item: TesseraItem; isNew: boolean } | null;
  askDialog: (config: DialogConfig) => Promise<DialogResult | null>;
  setSnapshot: Dispatch<SetStateAction<TesseraSnapshot>>;
  showToast: (message: string) => void;
  openItemInZen: (id: string) => Promise<void>;
  applyItemUpdateWithWip: (id: string, patch: Partial<TesseraItem>) => void;
  openNewDraftInZen: (partial?: Partial<ItemDraftInput>) => Promise<void>;
  handleCreateTether: (fromId: string, toId: string) => Promise<void>;
  handleEditTether: (tether: Tether) => Promise<void>;
  handleStartFocus: (item: string | TesseraItem) => Promise<void>;
  handleRollOverOverdue: () => void;
}

export function DeskPanel({
  prefs, setPrefs, snapshot, filteredItems, workspaceItems, overdueItems, workspaceClusters,
  deskTabs, activeFocus, zenTarget, askDialog, setSnapshot, showToast,
  openItemInZen, applyItemUpdateWithWip, openNewDraftInZen,
  handleCreateTether, handleEditTether, handleStartFocus, handleRollOverOverdue
}: DeskPanelProps) {
  return (
    <>
        {prefs.view === "desk" && prefs.expandedPlanning !== true && (
          <div className="scroll-view">
            <div className="view-shell" style={{ maxWidth: 460, margin: "48px auto", textAlign: "center", padding: 24 }}>
              <h3 style={{ margin: "0 0 8px" }}>Expanded Planning is Off</h3>
              <p style={{ margin: "0 0 16px", fontSize: "var(--fs-secondary)", color: "var(--text-secondary)" }}>
                Enable Expanded Planning to use the spatial Desk canvas and link task sequences into Todos.
              </p>
              <button
                type="button"
                className="pill-btn primary"
                onClick={() => setPrefs((p) => ({ ...p, expandedPlanning: true }))}
              >
                Enable Expanded Planning
              </button>
            </div>
          </div>
        )}
        {prefs.view === "desk" && prefs.expandedPlanning === true && (
          <DeskView
            items={filteredItems}
            allItems={workspaceItems}
            overdueItems={overdueItems}
            onRollOverOverdue={handleRollOverOverdue}
            clusters={workspaceClusters}
            tethers={snapshot.tethers}
            workspaces={snapshot.workspaces}
            deskTabs={deskTabs}
            activeDeskTabId={prefs.activeDeskTabId ?? deskTabs[0]?.id ?? "desk_all"}
            clusterFilter={prefs.clusterFilter}
            activeFocus={activeFocus}
            selectedItemId={zenTarget && !zenTarget.isNew ? zenTarget.item.id : null}
            deskTimeFilter={prefs.deskTimeFilter}
            vitalityFilter={prefs.vitalityFilter}
            controlsHidden={prefs.controlsHidden}
            onSelectDeskTab={(tabId) => {
              const tab = deskTabs.find((t) => t.id === tabId);
              setPrefs((p) => ({
                ...p,
                activeDeskTabId: tabId,
                clusterFilter: tab?.clusterId ?? "all"
              }));
            }}
            onAddDeskTab={async () => {
              const res = await askDialog({
                title: "New Desk Spatial Tab",
                message: "Creates a Desk tab paired with a spatial cluster zone:",
                hasInput: true,
                placeholder: "e.g. Sprint Architecture",
                confirmText: "Add Tab"
              });
              if (!res?.value.trim()) return;
              const now = Date.now();
              const name = res.value.trim();
              const wsId =
                prefs.activeWorkspaceId === ALL_WORKSPACES_ID
                  ? (snapshot.workspaces.find((w) => !w.deletedAt)?.id ?? "ws_personal")
                  : prefs.activeWorkspaceId;
              const clId = createLocalId("c");
              const tabId = createLocalId("dtab");
              setSnapshot((prev) => ({
                ...prev,
                updatedAt: now,
                clusters: [...prev.clusters, { id: clId, workspaceId: wsId, name, x: 120, y: 120, w: 620, h: 420, color: "sky", updatedAt: now }],
                deskTabs: [...(prev.deskTabs ?? deskTabs), { id: tabId, label: name, clusterId: clId, locked: false, updatedAt: now }]
              }));
              setPrefs((p) => ({ ...p, activeDeskTabId: tabId, clusterFilter: clId }));
              showToast(`Added Desk tab "${name}"`);
            }}
            onDeleteDeskTab={(tabId) => {
              const now = Date.now();
              const visibleClusterIds = new Set(workspaceClusters.map((c) => c.id));
              const nextAlive = deskTabs.find(
                (t) => t.id !== tabId && !t.deletedAt && (t.clusterId === "all" || visibleClusterIds.has(t.clusterId))
              );
              const nextTabId = nextAlive?.id ?? "desk_all";
              const nextClusterFilter = nextAlive?.clusterId ?? "all";
              setSnapshot((prev) => {
                const currentTabs = prev.deskTabs ?? deskTabs;
                const deletedTab = currentTabs.find((t) => t.id === tabId);
                const deletedClusterId = deletedTab?.clusterId && deletedTab.clusterId !== "all" ? deletedTab.clusterId : null;
                const nextTabs = currentTabs.map((t) => (t.id === tabId ? { ...t, deletedAt: now, updatedAt: now } : t));
                return {
                  ...prev,
                  updatedAt: now,
                  deskTabs: nextTabs,
                  clusters: prev.clusters.map((c) =>
                    deletedClusterId && c.id === deletedClusterId ? { ...c, deletedAt: now, updatedAt: now } : c
                  ),
                  items: deletedClusterId
                    ? prev.items.map((it) =>
                        !it.deletedAt && it.clusterId === deletedClusterId
                          ? { ...it, clusterId: null, updatedAt: now }
                          : it
                      )
                    : prev.items
                };
              });
              if (prefs.activeDeskTabId === tabId) {
                setPrefs((p) => ({
                  ...p,
                  activeDeskTabId: nextTabId,
                  clusterFilter: nextClusterFilter
                }));
              }
            }}
            onChangeDeskTimeFilter={(tf) => setPrefs((p) => ({ ...p, deskTimeFilter: tf }))}
            onChangeVitalityFilter={(v) => setPrefs((p) => ({ ...p, vitalityFilter: v }))}
            onSelectItem={(id) => void openItemInZen(id)}
            onMoveItem={(id, x, y) => applyItemUpdateWithWip(id, { x, y })}
            onCreateAtPoint={(x, y, clusterId) => {
              const targetCluster = clusterId ? workspaceClusters.find((c) => c.id === clusterId && !c.deletedAt) : null;
              void openNewDraftInZen({
                x,
                y,
                clusterId: targetCluster ? targetCluster.id : null,
                ...(targetCluster ? { workspaceId: targetCluster.workspaceId } : {})
              });
            }}
            onCreateTether={handleCreateTether}
            onEditTether={handleEditTether}
            onStartFocus={(id) => void handleStartFocus(id)}
            onUpdateItem={applyItemUpdateWithWip}
          />
        )}
    </>
  );
}
