import type { Dispatch, ReactNode, SetStateAction } from "react";
import type { AppPreferences, TasksSubView, ViewLens } from "@tessera/core";
import { useSheetSwipeDismiss } from "../hooks/useSheetSwipeDismiss";
import { triggerHaptic } from "../services/nativeBridge";
import {
  CheckSquare,
  Columns3,
  Eye,
  EyeOff,
  GitBranch,
  MoreHorizontal,
  PenTool,
  Settings,
  Table2,
  Waves
} from "lucide-react";

interface AndroidBottomNavProps {
  prefs: AppPreferences;
  setPrefs: Dispatch<SetStateAction<AppPreferences>>;
  moreSheetOpen: boolean;
  setMoreSheetOpen: Dispatch<SetStateAction<boolean>>;
  setSyncOpen: Dispatch<SetStateAction<boolean>>;
}

const PRIMARY_TABS: Array<{ key: string; label: string; icon: ReactNode; view: ViewLens; sub: TasksSubView }> = [
  { key: "today", label: "Today", icon: <CheckSquare size={20} />, view: "tasks", sub: "todos" },
  { key: "list", label: "List", icon: <Table2 size={20} />, view: "tasks", sub: "table" },
  { key: "board", label: "Board", icon: <Columns3 size={20} />, view: "tasks", sub: "board" }
];

const MORE_VIEWS: Array<{ key: ViewLens; label: string; sub: string; icon: ReactNode }> = [
  { key: "whiteboard", label: "Draw", sub: "Whiteboard", icon: <PenTool size={20} /> },
  { key: "constellation", label: "Stars", sub: "Task graph", icon: <GitBranch size={20} /> },
  { key: "river", label: "River", sub: "Focus insights", icon: <Waves size={20} /> },
  { key: "settings", label: "Tones", sub: "Alerts, media, backup", icon: <Settings size={20} /> }
];

const MORE_VIEW_KEYS = new Set<ViewLens>(["whiteboard", "constellation", "river", "settings", "desk"]);

export function AndroidBottomNav({
  prefs,
  setPrefs,
  moreSheetOpen,
  setMoreSheetOpen,
  setSyncOpen
}: AndroidBottomNavProps) {
  const isMoreActive = moreSheetOpen || MORE_VIEW_KEYS.has(prefs.view);
  const { sheetRef, sheetSwipeHandlers } = useSheetSwipeDismiss({
    onDismiss: () => setMoreSheetOpen(false)
  });

  return (
    <>
      {moreSheetOpen && (
        <div
          className="android-sheet-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="More views and tools"
          onClick={() => setMoreSheetOpen(false)}
        >
          <div
            ref={sheetRef}
            className="android-sheet-panel"
            onClick={(e) => e.stopPropagation()}
            {...sheetSwipeHandlers}
          >
            <div className="android-sheet-handle" aria-hidden="true" />
            <div className="android-sheet-title">More</div>
            <div className="android-more-grid">
              {MORE_VIEWS.map((item) => {
                const active = prefs.view === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    className={`android-more-card ${active ? "active" : ""}`}
                    onClick={() => {
                      setPrefs((p) => ({ ...p, view: item.key }));
                      setMoreSheetOpen(false);
                    }}
                  >
                    <span className="android-more-icon">{item.icon}</span>
                    <span className="android-more-label">{item.label}</span>
                    <span className="android-more-sub">{item.sub}</span>
                  </button>
                );
              })}
            </div>

            <div className="android-more-actions">
              <button
                type="button"
                className="android-more-action-btn"
                onClick={() => {
                  setPrefs((p) => ({ ...p, controlsHidden: !p.controlsHidden }));
                  setMoreSheetOpen(false);
                }}
              >
                {prefs.controlsHidden ? <Eye size={16} /> : <EyeOff size={16} />}
                <span>{prefs.controlsHidden ? "Show Bar" : "Hide Bar"}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <nav className="android-bottom-nav" aria-label="Android Bottom Navigation">
        {PRIMARY_TABS.map((tab) => {
          const active = !moreSheetOpen && prefs.view === "tasks" && (prefs.tasksMode ?? "todos") === tab.sub;
          return (
            <button
              key={tab.key}
              type="button"
              className={`android-nav-item ${active ? "active" : ""}`}
              aria-current={active ? "page" : undefined}
              onClick={() => {
                triggerHaptic("tick");
                setMoreSheetOpen(false);
                setPrefs((p) => ({ ...p, view: tab.view, tasksMode: tab.sub }));
              }}
            >
              <span className="android-nav-pill">{tab.icon}</span>
              <span className="android-nav-label">{tab.label}</span>
            </button>
          );
        })}

        <button
          type="button"
          className={`android-nav-item ${isMoreActive ? "active" : ""}`}
          aria-expanded={moreSheetOpen}
          aria-haspopup="dialog"
          onClick={() => setMoreSheetOpen((open) => !open)}
        >
          <span className="android-nav-pill">
            <MoreHorizontal size={20} />
          </span>
          <span className="android-nav-label">More</span>
        </button>
      </nav>
    </>
  );
}
