import { Maximize2, Play } from "lucide-react";
import type { CanvasBoard } from "../../types/vault";

interface MobileCanvasHeaderProps {
  boards: CanvasBoard[];
  activeBoardId: string;
  zoom: number;
  hasFrames: boolean;
  onSwitchBoard: (boardId: string) => void;
  onFitScreen: () => void;
  onResetZoom: () => void;
  onStartPresentation: () => void;
}

export function MobileCanvasHeader({
  boards,
  activeBoardId,
  zoom,
  hasFrames,
  onSwitchBoard,
  onFitScreen,
  onResetZoom,
  onStartPresentation,
}: MobileCanvasHeaderProps) {
  const activeBoard = boards.find((b) => b.id === activeBoardId) ?? boards[0];

  return (
    <div className="canvas-top-wrap">
      <div className="canvas-toolbar canvas-top-pill">
        {boards.length > 1 ? (
          <select
            value={activeBoardId}
            aria-label="Switch Canvas Board"
            onChange={(e) => onSwitchBoard(e.target.value)}
            style={{
              background: "transparent",
              border: "none",
              fontWeight: 600,
              fontSize: "var(--text-secondary)",
              outline: "none",
              maxWidth: 150,
            }}
          >
            {boards.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        ) : (
          <span
            style={{
              fontWeight: 600,
              fontSize: "var(--text-secondary)",
              maxWidth: 160,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              padding: "0 4px",
            }}
          >
            {activeBoard?.name ?? "Main Canvas"}
          </span>
        )}
        <span
          className="canvas-view-only-badge"
          style={{
            fontSize: "var(--text-micro)",
            color: "var(--text-muted)",
            padding: "2px 6px",
            borderRadius: 6,
            background: "var(--bg-surface)",
            border: "1px solid var(--border-subtle)",
          }}
        >
          View Only
        </span>
      </div>

      <div className="canvas-toolbar canvas-top-pill">
        <button
          type="button"
          className="icon-btn"
          onClick={onFitScreen}
          title="Fit Canvas to Screen"
          aria-label="Fit Canvas to Screen"
        >
          <Maximize2 size={15} />
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={onResetZoom}
          title="Reset Zoom to 100%"
          style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-meta)", minWidth: 42 }}
        >
          {Math.round(zoom * 100)}%
        </button>
        {hasFrames && (
          <button
            type="button"
            className="icon-btn bordered"
            onClick={onStartPresentation}
            title="Present Frames"
          >
            <Play size={14} />
          </button>
        )}
      </div>
    </div>
  );
}
