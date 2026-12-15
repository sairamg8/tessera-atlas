import type { Dispatch, ReactNode, SetStateAction } from "react";
import { normalizeIsoDate, type AppPreferences, type TesseraItem, type TesseraSnapshot, type TimeFilter, type ViewLens, type Workspace } from "@tessera/core";
import { useLocalDayKey } from "../hooks/useLocalDayKey";
import {
  CheckSquare,
  Eye,
  EyeOff,
  GitBranch,
  LayoutGrid,
  PenTool,
  Search,
  Settings,
  Waves
} from "lucide-react";
import { WorkspaceTabs } from "./WorkspaceTabs";
import { createLocalId } from "../services/createLocalId";
import type { DialogConfig, DialogResult } from "./modalTypes";

interface AppChromeProps {
  prefs: AppPreferences;
  setPrefs: Dispatch<SetStateAction<AppPreferences>>;
  androidUi?: boolean;
  workspaces: Workspace[];
  items: TesseraItem[];
  filteredCount: number;
  totalInWorkspace: number;
  isOnline?: boolean;
  pendingSync?: boolean;
  driveConnected?: boolean;
  syncing?: boolean;
  syncError?: boolean;
  setCmdOpen: Dispatch<SetStateAction<boolean>>;
  setSyncOpen?: Dispatch<SetStateAction<boolean>>;
  showToast: (message: string) => void;
  askDialog: (config: DialogConfig) => Promise<DialogResult | null>;
  setSnapshot: Dispatch<SetStateAction<TesseraSnapshot>>;
}

export function AppChrome({
  prefs,
  setPrefs,
  androidUi = false,
  workspaces,
  items,
  filteredCount,
  totalInWorkspace,
  setCmdOpen,
  showToast,
  askDialog,
  setSnapshot
}: AppChromeProps) {
  const dayKey = useLocalDayKey();
  const activeDateIso = normalizeIsoDate(prefs.selectedDateIso, dayKey);
  const hideAndroidStrip =
    androidUi && (prefs.view === "settings" || prefs.view === "river" || prefs.view === "whiteboard");
  if (hideAndroidStrip) return null;
  const lenses: Array<{ key: ViewLens; label: string; icon: ReactNode }> = [
    { key: "tasks", label: "Tasks", icon: <CheckSquare size={14} /> },
    ...(prefs.expandedPlanning === true ? [{ key: "desk" as ViewLens, label: "Desk", icon: <LayoutGrid size={14} /> }] : []),
    { key: "whiteboard", label: "Whiteboard", icon: <PenTool size={14} /> },
    { key: "constellation", label: "Constellation", icon: <GitBranch size={14} /> },
    { key: "river", label: "River", icon: <Waves size={14} /> },
    { key: "settings", label: "Settings", icon: <Settings size={14} /> }
  ];

  return (
    <>
      {!prefs.controlsHidden ? (
        <header className="top-chrome">
          <div className="top-nav-row">
            <div className="brand-group">
              <button type="button" className="cmd-btn" onClick={() => setCmdOpen(true)} title="Jump or Run (Ctrl/Cmd + K)">
                <Search size={13} />
                <span className="cmd-label-full">Jump or Run…</span>
                <span className="cmd-label-short">Jump…</span>
                <kbd>⌘K</kbd>
              </button>
            </div>

            <nav className="lens-switcher" role="tablist" aria-label="Workspace Lenses">
              {lenses.map((l) => (
                <button
                  key={l.key}
                  type="button"
                  role="tab"
                  aria-selected={prefs.view === l.key}
                  className={`lens-tab ${prefs.view === l.key ? "active" : ""}`}
                  onClick={() => setPrefs((p) => ({ ...p, view: l.key }))}
                >
                  {l.icon}
                  <span>{l.label}</span>
                </button>
              ))}
            </nav>

            <div className="nav-actions-group">
              <button
                type="button"
                className="icon-btn mobile-hide-action"
                title="Hide Controls (Press H)"
                onClick={() => setPrefs((p) => ({ ...p, controlsHidden: true }))}
              >
                <EyeOff size={15} />
              </button>
            </div>
          </div>

          <WorkspaceTabs
            workspaces={workspaces}
            items={items}
            activeWorkspaceId={prefs.activeWorkspaceId}
            timeFilter={prefs.timeFilter}
            selectedDateIso={activeDateIso}
            showTimeRibbon={
              prefs.view === "tasks"
                ? (prefs.tasksMode ?? "todos") !== "todos"
                : prefs.view !== "desk" && prefs.view !== "whiteboard" && prefs.view !== "river" && prefs.view !== "settings"
            }
            filteredCount={filteredCount}
            totalInWorkspace={totalInWorkspace}
            singleWipMode={prefs.singleWipMode !== false}
            onToggleSingleWip={() =>
              setPrefs((p) => {
                const next = p.singleWipMode === false;
                showToast(next ? "Single-WIP Auto-Hold enabled" : "Multi-WIP mode enabled");
                return { ...p, singleWipMode: next };
              })
            }
            onSelectWorkspace={(id) =>
              setPrefs((p) => ({
                ...p,
                activeWorkspaceId: id,
                clusterFilter: "all",
                activeDeskTabId: "desk_all"
              }))
            }
            onCreateWorkspace={async () => {
              const res = await askDialog({
                title: "Create New Workspace",
                hasInput: true,
                placeholder: "e.g. Research, Client Work, Side Project…",
                confirmText: "Create Workspace"
              });
              if (!res?.value.trim()) return;
              const now = Date.now();
              const wsId = createLocalId("ws");
              setSnapshot((prev) => ({
                ...prev,
                updatedAt: now,
                workspaces: [
                  ...prev.workspaces,
                  {
                    id: wsId,
                    name: res.value.trim(),
                    icon: "📁",
                    colorHex: "#4f46e5",
                    isDefault: false,
                    sortOrder: prev.workspaces.length,
                    createdAt: now,
                    updatedAt: now
                  }
                ]
              }));
              setPrefs((p) => ({ ...p, activeWorkspaceId: wsId, clusterFilter: "all", activeDeskTabId: "desk_all" }));
              showToast(`Created workspace "${res.value.trim()}"`);
            }}
            onSelectTimeFilter={(tf: TimeFilter) => setPrefs((p) => ({ ...p, timeFilter: tf, selectedDateIso: null }))}
            onClearDateFilter={() => setPrefs((p) => ({ ...p, selectedDateIso: null }))}
          />
        </header>
      ) : (
        <button
          type="button"
          className="restore-chrome-btn"
          onClick={() => setPrefs((p) => ({ ...p, controlsHidden: false }))}
        >
          <Eye size={14} color="var(--accent-primary)" />
          <span>Show Controls (H)</span>
        </button>
      )}
    </>
  );
}
