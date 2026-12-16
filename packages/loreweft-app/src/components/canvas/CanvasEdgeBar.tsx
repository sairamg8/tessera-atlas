import { ArrowLeftRight, Trash2 } from "lucide-react";
import type { CanvasEdge, ConnectorMarker, ConnectorRouting } from "../../types/vault";

const MARKERS: ConnectorMarker[] = ["none", "arrow", "triangle", "circle", "diamond"];

interface CanvasEdgeBarProps {
  edge: CanvasEdge;
  top: number;
  onPatchEdge: (edgeId: string, patch: Partial<CanvasEdge>) => void;
  onFlipEdge: (edgeId: string) => void;
  onDeleteEdge: (edgeId: string) => void;
}

export function CanvasEdgeBar({ edge, top, onPatchEdge, onFlipEdge, onDeleteEdge }: CanvasEdgeBarProps) {
  return (
    <div
      className="canvas-toolbar canvas-selection-bar"
      style={{
        position: "absolute",
        top,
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
          className={`icon-btn bordered ${(edge.routing ?? "curve") === r ? "active" : ""}`}
          style={{ height: 26, fontSize: "var(--text-micro)", textTransform: "capitalize" }}
          onClick={() => onPatchEdge(edge.id, { routing: r })}
        >
          {r}
        </button>
      ))}

      <select
        value={edge.endMarker ?? "arrow"}
        onChange={(e) =>
          onPatchEdge(edge.id, { endMarker: e.target.value as ConnectorMarker })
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
        onClick={() => onFlipEdge(edge.id)}
        title="Flip Connector Direction"
      >
        <ArrowLeftRight size={13} />
      </button>

      <button
        className={`icon-btn bordered ${edge.strokeStyle === "dashed" ? "active" : ""}`}
        style={{ height: 26, fontSize: "var(--text-micro)" }}
        onClick={() =>
          onPatchEdge(edge.id, {
            strokeStyle: edge.strokeStyle === "dashed" ? "solid" : "dashed",
          })
        }
      >
        Dash
      </button>

      <input
        type="text"
        value={edge.label ?? ""}
        onChange={(e) => onPatchEdge(edge.id, { label: e.target.value })}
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
        onClick={() => onDeleteEdge(edge.id)}
        title="Delete Connector"
        style={{ color: "var(--status-warn)" }}
      >
        <Trash2 size={14} />
      </button>
    </div>
  );
}
