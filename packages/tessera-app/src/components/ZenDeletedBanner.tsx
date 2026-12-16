export function ZenDeletedBanner({ onRecover }: { onRecover: () => void }) {
  return (
    <div role="status" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "8px 12px", color: "var(--danger)", background: "var(--surface-card)" }}>
      <span style={{ flex: "1 1 240px" }}>This task was deleted elsewhere. Your draft is preserved here.</span>
      <button type="button" className="primary-btn" style={{ minHeight: 40, padding: "7px 12px" }} onClick={onRecover}>
        Recover as new task
      </button>
    </div>
  );
}
