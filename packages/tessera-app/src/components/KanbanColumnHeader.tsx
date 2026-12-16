interface KanbanColumnHeaderProps {
  label: string;
  color?: string;
  count: number;
  onRemove?: () => void;
}

export function KanbanColumnHeader({ label, color, count, onRemove }: KanbanColumnHeaderProps) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingBottom: 6, borderBottom: "1px solid var(--border-subtle)" }}>
      <span style={{ fontSize: "var(--text-meta)", fontWeight: 700, textTransform: "uppercase", color }}>{label}</span>
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <span className="key-badge">{count}</span>
        {onRemove && (
          <button
            type="button"
            className="tab-del-x"
            title="Remove Column"
            onClick={(e) => {
              e.stopPropagation();
              onRemove();
            }}
          >
            ✕
          </button>
        )}
      </div>
    </div>
  );
}
