import { ChevronLeft, ChevronRight } from "lucide-react";
import type { CanvasNode } from "../../types/vault";

interface CanvasPresentationOverlayProps {
  frames: CanvasNode[];
  slideIndex: number;
  onPrev: () => void;
  onNext: () => void;
  onExit: () => void;
}

export function CanvasPresentationOverlay({
  frames,
  slideIndex,
  onPrev,
  onNext,
  onExit,
}: CanvasPresentationOverlayProps) {
  return (
    <div
      className="canvas-toolbar"
      style={{
        position: "absolute",
        bottom: 20,
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: 40,
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "8px 14px",
        borderRadius: 999,
        background: "var(--bg-elevated)",
        border: "1px solid var(--accent)",
        boxShadow: "var(--shadow-lg)",
        fontSize: "var(--text-secondary)",
      }}
    >
      <button
        type="button"
        className="icon-btn"
        disabled={slideIndex <= 0}
        onClick={onPrev}
      >
        <ChevronLeft size={16} />
      </button>
      <span style={{ fontWeight: 600 }}>
        {frames[slideIndex]?.title ?? "Slide"} ({slideIndex + 1}/{frames.length})
      </span>
      <button
        type="button"
        className="icon-btn"
        disabled={slideIndex >= frames.length - 1}
        onClick={onNext}
      >
        <ChevronRight size={16} />
      </button>
      <button type="button" className="icon-btn bordered" onClick={onExit}>
        Exit (Esc)
      </button>
    </div>
  );
}
