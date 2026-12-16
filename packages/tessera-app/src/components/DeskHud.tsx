interface DeskHudProps {
  zoom: number;
  onAddCard: () => void;
  onZoomOut: () => void;
  onZoomIn: () => void;
  onFit: () => void;
}

export function DeskHud({ zoom, onAddCard, onZoomOut, onZoomIn, onFit }: DeskHudProps) {
  return (
    <div className="desk-hud" onPointerDown={(e) => e.stopPropagation()}>
      <div style={{ display: "flex", gap: 4, padding: "4px 6px", borderRadius: 10, background: "var(--surface-1)", border: "1px solid var(--border-subtle)", boxShadow: "var(--shadow-float)", alignItems: "center", fontFamily: "var(--font-mono)", fontSize: "var(--text-meta)", fontVariantNumeric: "tabular-nums" }}>
        <button type="button" className="pill-btn" onClick={onAddCard} title="Add Note Card on Desk">
          + Card
        </button>
        <button type="button" className="pill-btn" onClick={onZoomOut}>−</button>
        <span style={{ minWidth: 38, textAlign: "center" }}>{Math.round(zoom * 100)}%</span>
        <button type="button" className="pill-btn" onClick={onZoomIn}>+</button>
        <button type="button" className="pill-btn" onClick={onFit}>Fit</button>
      </div>
    </div>
  );
}
