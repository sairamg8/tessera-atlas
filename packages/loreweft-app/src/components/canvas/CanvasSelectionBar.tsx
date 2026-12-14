import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceAround,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
  ArrowLeftRight,
  ArrowUpToLine,
  ArrowDownToLine,
  Copy,
  FileUp,
  Group,
  Lock,
  Pencil,
  Trash2,
  Ungroup,
  Unlock,
} from "lucide-react";
import type {
  CanvasEdge,
  CanvasNode,
  ConnectorMarker,
  ConnectorRouting,
  ShapeKind,
} from "../../types/vault";
import type { AlignMode } from "./canvasGeometry";
import { CANVAS_PALETTE } from "./CanvasToolDock";

function tintColor(val: string, pct: number, hexAlpha: string): string {
  if (val === "var(--bg-surface)") return val;
  if (val.startsWith("var(")) {
    return `color-mix(in srgb, ${val} ${pct}%, transparent)`;
  }
  return `${val}${hexAlpha}`;
}

interface CanvasSelectionBarProps {
  selectedNodes: CanvasNode[];
  selectedEdge: CanvasEdge | null;
  onPatchNodes: (patch: Partial<CanvasNode>) => void;
  onAlign: (mode: AlignMode) => void;
  onBringToFront: () => void;
  onSendToBack: () => void;
  onToggleGroup: () => void;
  onToggleLock: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onPromoteSticky: (nodeId: string) => void;
  onEditText?: (nodeId: string) => void;
  onPatchEdge: (edgeId: string, patch: Partial<CanvasEdge>) => void;
  onFlipEdge: (edgeId: string) => void;
  onDeleteEdge: (edgeId: string) => void;
}

const MARKERS: ConnectorMarker[] = ["none", "arrow", "triangle", "circle", "diamond"];
const SHAPES: ShapeKind[] = ["rect", "roundedRect", "ellipse", "diamond", "triangle"];

export function CanvasSelectionBar({
  selectedNodes,
  selectedEdge,
  onPatchNodes,
  onAlign,
  onBringToFront,
  onSendToBack,
  onToggleGroup,
  onToggleLock,
  onDuplicate,
  onDelete,
  onPromoteSticky,
  onEditText,
  onPatchEdge,
  onFlipEdge,
  onDeleteEdge,
}: CanvasSelectionBarProps) {
  if (selectedNodes.length === 0 && !selectedEdge) return null;
  const barTop = typeof window !== "undefined" && window.innerWidth <= 768 ? 106 : 62;

  if (selectedEdge && selectedNodes.length === 0) {
    return (
      <div
        className="canvas-toolbar canvas-selection-bar"
        style={{
          position: "absolute",
          top: barTop,
          left: "50%",
          transform: "translateX(-50%)",
          zIndex: 28,
          display: "flex",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 6,
          maxWidth: "calc(100vw - 32px)",
          padding: "6px 10px",
          borderRadius: 11,
          background: "var(--bg-elevated)",
          border: "1px solid var(--border-subtle)",
          boxShadow: "var(--shadow-lg)",
          fontSize: "var(--text-meta)",
        }}
      >
        {(["curve", "elbowed", "straight"] as ConnectorRouting[]).map((r) => (
          <button
            key={r}
            className={`icon-btn bordered ${(selectedEdge.routing ?? "curve") === r ? "active" : ""}`}
            style={{ height: 26, fontSize: "var(--text-micro)", textTransform: "capitalize" }}
            onClick={() => onPatchEdge(selectedEdge.id, { routing: r })}
          >
            {r}
          </button>
        ))}

        <select
          value={selectedEdge.endMarker ?? "arrow"}
          onChange={(e) =>
            onPatchEdge(selectedEdge.id, { endMarker: e.target.value as ConnectorMarker })
          }
          title="End Arrow Style"
          style={{
            height: 26,
            borderRadius: 6,
            border: "1px solid var(--border-subtle)",
            background: "var(--bg-surface)",
            fontSize: "var(--text-micro)",
            padding: "0 6px",
          }}
        >
          {MARKERS.map((m) => (
            <option key={m} value={m}>
              End: {m}
            </option>
          ))}
        </select>

        <button
          className="icon-btn"
          onClick={() => onFlipEdge(selectedEdge.id)}
          title="Flip Connector Direction"
        >
          <ArrowLeftRight size={13} />
        </button>

        <button
          className={`icon-btn bordered ${selectedEdge.strokeStyle === "dashed" ? "active" : ""}`}
          style={{ height: 26, fontSize: "var(--text-micro)" }}
          onClick={() =>
            onPatchEdge(selectedEdge.id, {
              strokeStyle: selectedEdge.strokeStyle === "dashed" ? "solid" : "dashed",
            })
          }
        >
          Dash
        </button>

        <input
          type="text"
          value={selectedEdge.label ?? ""}
          onChange={(e) => onPatchEdge(selectedEdge.id, { label: e.target.value })}
          placeholder="Edge label…"
          style={{
            width: 110,
            height: 26,
            padding: "0 7px",
            borderRadius: 6,
            border: "1px solid var(--border-subtle)",
            background: "var(--bg-surface)",
            fontSize: "var(--text-meta)",
            outline: "none",
          }}
        />

        <button
          className="icon-btn"
          onClick={() => onDeleteEdge(selectedEdge.id)}
          title="Delete Connector"
          style={{ color: "var(--status-warn)" }}
        >
          <Trash2 size={14} />
        </button>
      </div>
    );
  }

  const first = selectedNodes[0];
  const isAllLocked = selectedNodes.every((n) => n.locked);
  const isGrouped = selectedNodes.length >= 2 && selectedNodes.every((n) => n.groupId && n.groupId === first.groupId);

  return (
    <div
      className="canvas-toolbar canvas-selection-bar"
      style={{
        position: "absolute",
        top: barTop,
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: 28,
        display: "flex",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 5,
        padding: "6px 10px",
        borderRadius: 11,
        background: "var(--bg-elevated)",
        border: "1px solid var(--border-subtle)",
        boxShadow: "var(--shadow-lg)",
        fontSize: "var(--text-meta)",
        maxWidth: "calc(100vw - 32px)",
      }}
    >
      {/* Shape / Color Controls */}
      {(first.type === "shape" || first.type === "frame" || first.type === "sticky") && (
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          {CANVAS_PALETTE.slice(0, 6).map((c) => (
            <button
              key={c.value}
              onClick={() =>
                onPatchNodes(
                  first.type === "shape"
                    ? { strokeColor: c.value, fillColor: tintColor(c.value, 14, "24") }
                    : { fillColor: tintColor(c.value, 12, "1e") }
                )
              }
              title={`Color: ${c.label}`}
              style={{
                width: 24,
                height: 24,
                borderRadius: "50%",
                background: c.value,
                border: "1px solid var(--border-strong)",
                cursor: "pointer",
              }}
            />
          ))}
        </div>
      )}

      {first.type === "shape" && (
        <>
          <select
            value={first.shapeKind ?? "roundedRect"}
            onChange={(e) => onPatchNodes({ shapeKind: e.target.value as ShapeKind })}
            style={{
              height: 26,
              borderRadius: 6,
              border: "1px solid var(--border-subtle)",
              background: "var(--bg-surface)",
              fontSize: "var(--text-micro)",
              padding: "0 6px",
            }}
          >
            {SHAPES.map((sk) => (
              <option key={sk} value={sk}>
                {sk}
              </option>
            ))}
          </select>
          <button
            className={`icon-btn bordered ${first.renderStyle === "scribbled" ? "active" : ""}`}
            style={{ height: 26, fontSize: "var(--text-micro)" }}
            onClick={() =>
              onPatchNodes({
                renderStyle: first.renderStyle === "scribbled" ? "general" : "scribbled",
              })
            }
          >
            {first.renderStyle === "scribbled" ? "Scribbled" : "General"}
          </button>
          <button
            className={`icon-btn bordered ${first.strokeStyle === "dashed" ? "active" : ""}`}
            style={{ height: 26, fontSize: "var(--text-micro)" }}
            onClick={() =>
              onPatchNodes({
                strokeStyle: first.strokeStyle === "dashed" ? "solid" : "dashed",
              })
            }
          >
            Dash
          </button>
        </>
      )}

      {selectedNodes.length === 1 &&
        onEditText &&
        (first.type === "shape" || first.type === "text" || first.type === "frame") && (
          <button
            className="icon-btn bordered"
            style={{ fontSize: "var(--text-micro)" }}
            onClick={() => onEditText(first.id)}
            title="Edit text"
          >
            <Pencil size={12} /> Edit Text
          </button>
        )}

      {selectedNodes.length === 1 && first.type === "sticky" && (
        <button
          className="icon-btn bordered"
          style={{ fontSize: "var(--text-micro)", color: "var(--accent)" }}
          onClick={() => onPromoteSticky(first.id)}
          title="Promote Sticky Card into a real local .md Vault Note"
        >
          <FileUp size={12} /> Promote to Note
        </button>
      )}

      {/* Align & Distribute (when 2+ nodes selected) */}
      {selectedNodes.length >= 2 && (
        <>
          <span style={{ width: 1, height: 16, background: "var(--border-subtle)" }} />
          <button className="icon-btn" onClick={() => onAlign("left")} title="Align Left">
            <AlignStartVertical size={13} />
          </button>
          <button className="icon-btn" onClick={() => onAlign("centerH")} title="Align Center H">
            <AlignCenterVertical size={13} />
          </button>
          <button className="icon-btn" onClick={() => onAlign("right")} title="Align Right">
            <AlignEndVertical size={13} />
          </button>
          <button className="icon-btn" onClick={() => onAlign("top")} title="Align Top">
            <AlignStartHorizontal size={13} />
          </button>
          <button className="icon-btn" onClick={() => onAlign("centerV")} title="Align Middle V">
            <AlignCenterHorizontal size={13} />
          </button>
          <button className="icon-btn" onClick={() => onAlign("bottom")} title="Align Bottom">
            <AlignEndHorizontal size={13} />
          </button>
          {selectedNodes.length >= 3 && (
            <>
              <button className="icon-btn" onClick={() => onAlign("distH")} title="Distribute Horizontally">
                <AlignHorizontalSpaceAround size={13} />
              </button>
              <button className="icon-btn" onClick={() => onAlign("distV")} title="Distribute Vertically">
                <AlignVerticalSpaceAround size={13} />
              </button>
            </>
          )}
          <button
            className="icon-btn"
            onClick={onToggleGroup}
            title={isGrouped ? "Ungroup (Ctrl/⌘Shift+G)" : "Group (Ctrl/⌘G)"}
          >
            {isGrouped ? <Ungroup size={13} /> : <Group size={13} />}
          </button>
        </>
      )}

      <span style={{ width: 1, height: 16, background: "var(--border-subtle)" }} />

      {/* Z-Order, Lock, Duplicate, Delete */}
      <button className="icon-btn" onClick={onBringToFront} title="Bring to Front">
        <ArrowUpToLine size={13} />
      </button>
      <button className="icon-btn" onClick={onSendToBack} title="Send to Back">
        <ArrowDownToLine size={13} />
      </button>
      <button
        className={`icon-btn ${isAllLocked ? "active" : ""}`}
        onClick={onToggleLock}
        title={isAllLocked ? "Unlock" : "Lock"}
      >
        {isAllLocked ? <Lock size={13} /> : <Unlock size={13} />}
      </button>
      <button className="icon-btn" onClick={onDuplicate} title="Duplicate (Ctrl/⌘D)">
        <Copy size={13} />
      </button>
      <button
        className="icon-btn"
        onClick={onDelete}
        title="Delete (Backspace)"
        style={{ color: "var(--status-warn)" }}
      >
        <Trash2 size={13} />
      </button>
    </div>
  );
}
