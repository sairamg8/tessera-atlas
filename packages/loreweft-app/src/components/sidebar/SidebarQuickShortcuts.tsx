import { Calendar, CalendarPlus, GitFork, LayoutGrid, Paperclip } from "lucide-react";
import type { DailyTaskSummary } from "../../lib/dailyTasks";
import type { WorkspaceMode } from "../../types/vault";

interface SidebarQuickShortcutsProps {
  activeMode: WorkspaceMode;
  activeBoardName: string;
  canvasShortcutLabel: string;
  attachmentCount: number;
  dailySummary: DailyTaskSummary;
  onOpenDailyNote: () => void;
  onOpenTomorrowNote: () => void;
  onOpenCanvas: () => void;
  onOpenCollections: () => void;
  onOpenAttachments: () => void;
}

export function SidebarQuickShortcuts({
  activeMode,
  activeBoardName,
  canvasShortcutLabel,
  attachmentCount,
  dailySummary,
  onOpenDailyNote,
  onOpenTomorrowNote,
  onOpenCanvas,
  onOpenCollections,
  onOpenAttachments,
}: SidebarQuickShortcutsProps) {
  const dailyTooltip =
    dailySummary.totalPendingCount === 0
      ? "Open Today's Daily Note (⌘D)"
      : `${dailySummary.totalPendingCount} open task${dailySummary.totalPendingCount === 1 ? "" : "s"}${
          dailySummary.carryForwardCount > 0
            ? ` · ${dailySummary.carryForwardCount} carried forward (oldest ${dailySummary.maxAgeDays}d)`
            : ""
        }`;

  return (
    <div style={{ padding: "8px", borderBottom: "1px solid var(--border-subtle)", display: "grid", gap: 2, minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 4, minWidth: 0 }}>
        <button
          type="button"
          className="icon-btn"
          style={{ justifyContent: "space-between", flex: "1 1 0", fontSize: "var(--text-meta)", minWidth: 0, overflow: "hidden" }}
          aria-label="Open Today's Daily Note"
          title={dailyTooltip}
          onClick={onOpenDailyNote}
        >
          <span style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
            <Calendar size={14} style={{ flexShrink: 0 }} />
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              Today's Note
            </span>
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5, flexShrink: 0 }}>
            {dailySummary.totalPendingCount > 0 && (
              <span className={`lw-daily-bubble tier-${dailySummary.urgency}`} title={dailyTooltip}>
                {dailySummary.totalPendingCount}
              </span>
            )}
            <span
              className="only-desktop"
              style={{ fontSize: "var(--text-micro)", color: "var(--text-muted)", fontFamily: "var(--font-mono)" }}
            >
              ⌘D
            </span>
          </span>
        </button>
        <button
          type="button"
          className="icon-btn"
          style={{
            padding: "0 8px",
            gap: 4,
            flex: "0 1 auto",
            minWidth: 0,
            maxWidth: "48%",
            overflow: "hidden",
            fontSize: "var(--text-meta)",
            color: "var(--text-secondary)",
          }}
          aria-label="Plan Tomorrow's Daily Note"
          title="Plan Tomorrow's Daily Note"
          onClick={onOpenTomorrowNote}
        >
          <CalendarPlus size={14} style={{ flexShrink: 0 }} />
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>
            Tomorrow
          </span>
        </button>
      </div>

      <button
        type="button"
        className={`icon-btn ${activeMode === "canvas" ? "active" : ""}`}
        style={{ justifyContent: "flex-start", width: "100%", fontSize: "var(--text-meta)", minWidth: 0, overflow: "hidden" }}
        title={`Open ${activeBoardName}`}
        onClick={onOpenCanvas}
      >
        <LayoutGrid size={14} style={{ flexShrink: 0 }} />
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>
          {canvasShortcutLabel}
        </span>
      </button>
      <button
        type="button"
        className={`icon-btn ${activeMode === "collections" ? "active" : ""}`}
        style={{ justifyContent: "flex-start", width: "100%", fontSize: "var(--text-meta)", minWidth: 0, overflow: "hidden" }}
        onClick={onOpenCollections}
      >
        <GitFork size={14} style={{ flexShrink: 0 }} />
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>
          Collections
        </span>
      </button>
      <button
        type="button"
        className={`icon-btn ${activeMode === "attachments" ? "active" : ""}`}
        style={{ justifyContent: "space-between", width: "100%", fontSize: "var(--text-meta)", minWidth: 0, overflow: "hidden" }}
        onClick={onOpenAttachments}
      >
        <span style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          <Paperclip size={14} style={{ flexShrink: 0 }} />
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>
            Files &amp; Media
          </span>
        </span>
        {attachmentCount > 0 && (
          <span style={{ fontSize: "var(--text-micro)", color: "var(--text-muted)", fontFamily: "var(--font-mono)", flexShrink: 0 }}>
            {attachmentCount}
          </span>
        )}
      </button>
    </div>
  );
}
