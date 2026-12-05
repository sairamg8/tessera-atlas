import type { MutableRefObject } from "react";
import type { ActiveFocusState, ClusterZone, TesseraItem, Tether, Workspace } from "@tessera/core";
import { formatFocusDisplay } from "@tessera/core";

interface DeskWorldProps {
  pan: { x: number; y: number };
  zoom: number;
  scopedClusters: ClusterZone[];
  tethers: Tether[];
  visibleIds: Set<string>;
  draftLine: string | null;
  itemMap: Map<string, TesseraItem>;
  getItemPos: (item: TesseraItem) => { x: number; y: number };
  onEditTether: (tether: Tether) => void;
  scopedItems: TesseraItem[];
  wsMap: Map<string, Workspace>;
  selectedItemId: string | null;
  activeFocus: ActiveFocusState | null;
  didDragRef: MutableRefObject<boolean>;
  onSelectItem: (id: string) => void;
  startCardDrag: (event: React.PointerEvent, item: TesseraItem) => void;
  onUpdateItem: (id: string, patch: Partial<TesseraItem>) => void;
  onStartFocus: (id: string) => void;
  startTetherDrag: (event: React.PointerEvent, item: TesseraItem, side: "left" | "right") => void;
}

export function DeskWorld({
  pan, zoom, scopedClusters, tethers, visibleIds, draftLine, itemMap, getItemPos,
  onEditTether, scopedItems, wsMap, selectedItemId, activeFocus, didDragRef,
  onSelectItem, startCardDrag, onUpdateItem, onStartFocus, startTetherDrag
}: DeskWorldProps) {
  return (
      <div className="desk-world" style={{ transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})` }}>
        {/* Clusters */}
        {scopedClusters.map((cl) => (
          <div
            key={cl.id}
            style={{
              position: "absolute",
              left: cl.x,
              top: cl.y,
              width: cl.w,
              height: cl.h,
              borderRadius: 22,
              border: "1.5px dashed var(--border-strong)",
              background: "var(--accent-glow)",
              opacity: 0.55
            }}
          >
            <span className="key-badge" style={{ margin: 12, display: "inline-block" }}>{cl.name}</span>
          </div>
        ))}

        {/* Tethers */}
        <svg width={4000} height={3000} style={{ position: "absolute", inset: 0, pointerEvents: "none", overflow: "visible" }}>
          {tethers
            .filter((t) => !t.deletedAt && visibleIds.has(t.from) && visibleIds.has(t.to))
            .map((t) => {
              const rawA = itemMap.get(t.from);
              const rawB = itemMap.get(t.to);
              if (!rawA || !rawB) return null;
              const a = getItemPos(rawA);
              const b = getItemPos(rawB);
              const x1 = a.x <= b.x ? a.x + 268 : a.x;
              const x2 = a.x <= b.x ? b.x : b.x + 268;
              const y1 = a.y + 72;
              const y2 = b.y + 72;
              const dx = Math.max(45, Math.abs(x2 - x1) * 0.45);
              const d = `M ${x1} ${y1} C ${x1 + (x2 >= x1 ? dx : -dx)} ${y1}, ${x2 - (x2 >= x1 ? dx : -dx)} ${y2}, ${x2} ${y2}`;
              return (
                <g key={t.id} style={{ pointerEvents: "auto", cursor: "pointer" }} onClick={() => onEditTether(t)}>
                  <path d={d} fill="none" stroke="var(--accent-primary)" strokeWidth={2.2} />
                  <text x={(x1 + x2) / 2} y={(y1 + y2) / 2 - 6} textAnchor="middle" fill="var(--accent-primary)" fontSize={11} fontWeight={600}>
                    {t.label}
                  </text>
                </g>
              );
            })}
          {draftLine && <path d={draftLine} fill="none" stroke="var(--spark)" strokeWidth={2.5} strokeDasharray="6 4" />}
        </svg>

        {/* Cards */}
        {scopedItems.map((item) => {
          const ws = wsMap.get(item.workspaceId);
          const isFocusing = activeFocus?.itemId === item.id;
          const pos = getItemPos(item);
          return (
            <article
              key={item.id}
              data-card-id={item.id}
              data-accent={item.accent}
              className={`desk-card ${selectedItemId === item.id ? "selected" : ""}`}
              style={{ left: pos.x, top: pos.y }}
              onClick={(e) => {
                e.stopPropagation();
                if (didDragRef.current) {
                  didDragRef.current = false;
                  return;
                }
                onSelectItem(item.id);
              }}
            >
              <div
                style={{ display: "flex", justifyContent: "space-between", alignItems: "center", cursor: "grab" }}
                onPointerDown={(e) => startCardDrag(e, item)}
              >
                <span className={`vitality-pill ${item.vitality}`}>{item.vitality}</span>
                <span className="key-badge">{item.key} {ws?.icon}</span>
              </div>

              <div style={{ fontWeight: 650, fontSize: "var(--text-secondary)" }}>{item.title}</div>

              {item.type === "checklist" && item.items ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }} onPointerDown={(e) => e.stopPropagation()}>
                  {item.items.map((ci) => (
                    <label key={ci.id} style={{ display: "flex", gap: 6, fontSize: "var(--text-meta)", color: "var(--text-secondary)", cursor: "pointer" }}>
                      <input
                        type="checkbox"
                        checked={ci.done}
                        onChange={() => {
                          const next = (item.items ?? []).map((x) => (x.id === ci.id ? { ...x, done: !x.done } : x));
                          onUpdateItem(item.id, { items: next });
                        }}
                      />
                      <span style={ci.done ? { textDecoration: "line-through", opacity: 0.6 } : undefined}>{ci.text}</span>
                    </label>
                  ))}
                </div>
              ) : item.type === "code" ? (
                <pre style={{ margin: 0, padding: 8, borderRadius: 8, background: "var(--code-bg)", color: "var(--code-text)", fontFamily: "var(--font-mono)", fontSize: "var(--text-micro)", overflowX: "auto" }}>
                  <code>{item.body}</code>
                </pre>
              ) : (
                <div style={{ fontSize: "var(--text-meta)", color: "var(--text-secondary)", lineHeight: 1.45, whiteSpace: "pre-wrap" }}>
                  {item.body.slice(0, 140)}
                </div>
              )}

              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 2 }} onPointerDown={(e) => e.stopPropagation()}>
                <span style={{ fontSize: "var(--text-micro)", color: "var(--text-muted)" }}>{item.status}</span>
                <button
                  type="button"
                  className={`focus-btn ${isFocusing && activeFocus ? (activeFocus.isOvertime ? "overtime" : activeFocus.running ? "running" : "paused") : ""}`}
                  onClick={() => onStartFocus(item.id)}
                >
                  {isFocusing && activeFocus
                    ? `${activeFocus.running ? "⏱" : "⏸"} ${formatFocusDisplay(activeFocus)}`
                    : `▶ ${item.estimatedMin}m`}
                </button>
              </div>

              <div className="connector-port port-left" onPointerDown={(e) => startTetherDrag(e, item, "left")} title="Drag to link" />
              <div className="connector-port port-right" onPointerDown={(e) => startTetherDrag(e, item, "right")} title="Drag to link" />
            </article>
          );
        })}
      </div>
  );
}
