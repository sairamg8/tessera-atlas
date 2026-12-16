import type { TesseraItem, Tether } from "@tessera/core";

interface Props {
  draft: TesseraItem;
  isNewDraft: boolean;
  linkedTethers: Tether[];
  pendingTetherIds: string[];
  itemMap: Map<string, TesseraItem>;
  allItems: TesseraItem[];
  onCreateTether: (fromId: string, toId: string) => void;
  onRemovePendingTether?: (targetId: string) => void;
  onEditTether: (tether: Tether) => void;
  onDeleteTether: (tetherId: string) => void;
  onSelectItem: (id: string) => void;
}

export function ZenTethersSection({
  draft, isNewDraft, linkedTethers, pendingTetherIds, itemMap, allItems,
  onCreateTether, onRemovePendingTether, onEditTether, onDeleteTether, onSelectItem
}: Props) {
  const linkedTargetIds = new Set(linkedTethers.map((t) => (t.from === draft.id ? t.to : t.from)));
  const availableLinkTargets = allItems.filter(
    (c) => !c.deletedAt && c.id !== draft.id && !pendingTetherIds.includes(c.id) && !linkedTargetIds.has(c.id)
  );

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 6 }}>
        <span style={{ fontSize: "var(--text-meta)", fontWeight: 700, color: "var(--text-muted)" }}>SYNAPSE TETHERS</span>
        <select
          className="select-pill"
          aria-label="Connect related card"
          value=""
          onChange={(e) => {
            if (e.target.value) onCreateTether(draft.id, e.target.value);
          }}
        >
          <option value="">+ Connect card…</option>
          {availableLinkTargets.map((c) => (
            <option key={c.id} value={c.id}>{c.key} · {c.title}</option>
          ))}
        </select>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
        {isNewDraft
          ? pendingTetherIds.map((targetId) => {
              const other = itemMap.get(targetId);
              if (!other) return null;
              return (
                <div key={targetId} className="zen-tether-row">
                  <span className="zen-tether-title" style={{ flex: 1, fontSize: "var(--text-meta)" }}>
                    → {other.key} · {other.title}
                  </span>
                  <span className="vitality-pill active">Linked on Save</span>
                  <button
                    type="button"
                    className="tab-del-x"
                    title="Remove pending link"
                    aria-label={`Remove link to ${other.key}`}
                    onClick={() => onRemovePendingTether?.(targetId)}
                  >
                    ✕
                  </button>
                </div>
              );
            })
          : linkedTethers.map((t) => {
              const other = itemMap.get(t.from === draft.id ? t.to : t.from);
              if (!other) return null;
              return (
                <div key={t.id} className="zen-tether-row">
                  <button
                    type="button"
                    className="zen-tether-nav"
                    onClick={() => onSelectItem(other.id)}
                  >
                    <span className="zen-tether-title">
                      {t.from === draft.id ? "→" : "←"} {other.key} · {other.title}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="vitality-pill active zen-tether-label-btn"
                    title="Relabel tether"
                    onClick={() => onEditTether(t)}
                  >
                    {t.label}
                  </button>
                  <button
                    type="button"
                    className="tab-del-x"
                    title="Unlink tether"
                    aria-label={`Unlink tether to ${other.key}`}
                    onClick={() => onDeleteTether(t.id)}
                  >
                    ✕
                  </button>
                </div>
              );
            })}
      </div>
    </div>
  );
}
