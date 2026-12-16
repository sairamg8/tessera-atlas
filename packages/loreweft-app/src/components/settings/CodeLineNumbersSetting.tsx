import { ListOrdered } from "lucide-react";
import { useVaultStore } from "../../store/useVaultStore";

/** Settings > Editor: line numbers in code blocks (display only; notes are not changed). */
export function CodeLineNumbersSetting() {
  const on = useVaultStore((s) => s.codeLineNumbers);
  const setOn = useVaultStore((s) => s.setCodeLineNumbers);
  return (
    <section className="lw-sync-card">
      <label
        style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, fontSize: "var(--fs-secondary)", cursor: "pointer" }}
      >
        <ListOrdered size={14} style={{ color: "var(--accent)" }} aria-hidden="true" />
        <span style={{ flex: 1 }}>Line numbers in code blocks</span>
        <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} />
      </label>
      <p style={{ margin: 0, fontSize: "var(--text-micro)", color: "var(--text-muted)" }}>
        Display only. The code saved in your notes does not change.
      </p>
    </section>
  );
}
