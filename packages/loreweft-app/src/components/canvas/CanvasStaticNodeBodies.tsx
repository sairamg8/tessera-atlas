import { Lock } from "lucide-react";
import type { CanvasNode } from "../../types/vault";
import { CanvasShapeSvg, FreehandStrokeSvg } from "./CanvasShapeSvg";

interface CanvasStaticNodeBodiesProps {
  node: CanvasNode;
  isEditing: boolean;
  isMobileViewer: boolean;
  updateCanvasNodes: (fn: (nodes: CanvasNode[]) => CanvasNode[]) => void;
  onStopEditing: () => void;
}

export function CanvasStaticNodeBodies({
  node,
  isEditing,
  isMobileViewer,
  updateCanvasNodes,
  onStopEditing,
}: CanvasStaticNodeBodiesProps) {
  if (node.type === "frame") {
    return (
      <div
        style={{
          position: "absolute",
          top: -26,
          left: 4,
          display: "flex",
          alignItems: "center",
          gap: 6,
          fontSize: "var(--text-meta)",
          fontWeight: 600,
          color: "var(--text-secondary)",
        }}
      >
        {isEditing ? (
          <input
            autoFocus
            value={node.title ?? "Frame"}
            onChange={(e) =>
              updateCanvasNodes((ns) =>
                ns.map((x) => (x.id === node.id ? { ...x, title: e.target.value } : x))
              )
            }
            onBlur={onStopEditing}
            style={{
              background: "var(--bg-surface)",
              border: "1px solid var(--accent)",
              borderRadius: 5,
              padding: "1px 6px",
              fontSize: "var(--text-meta)",
              fontWeight: 600,
              outline: "none",
            }}
          />
        ) : (
          <span>{node.title ?? "Frame"}</span>
        )}
        {node.locked && <Lock size={11} />}
      </div>
    );
  }

  if (node.type === "shape") {
    return (
      <>
        <CanvasShapeSvg node={node} />
        <div
          style={{
            position: "relative",
            zIndex: 1,
            flex: 1,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 14,
            textAlign: node.textAlign ?? "center",
          }}
        >
          {isEditing ? (
            <textarea
              autoFocus
              value={node.text ?? ""}
              onChange={(e) =>
                updateCanvasNodes((ns) =>
                  ns.map((x) => (x.id === node.id ? { ...x, text: e.target.value } : x))
                )
              }
              onBlur={onStopEditing}
              style={{
                width: "100%",
                height: "100%",
                background: "transparent",
                border: "none",
                textAlign: "center",
                fontSize: node.fontSize ?? 13.5,
                fontWeight: 500,
                resize: "none",
                outline: "none",
                userSelect: "text",
              }}
            />
          ) : (
            <span
              style={{
                fontSize: node.fontSize ?? 13.5,
                fontWeight: 500,
                color: node.textColor ?? "var(--text-primary)",
                whiteSpace: "pre-wrap",
                wordBreak: "break-word",
              }}
            >
              {node.text}
            </span>
          )}
        </div>
      </>
    );
  }

  if (node.type === "text") {
    return (
      <div style={{ flex: 1, display: "flex", alignItems: "center", padding: "4px 6px" }}>
        {isEditing ? (
          <textarea
            autoFocus
            value={node.text ?? ""}
            onChange={(e) =>
              updateCanvasNodes((ns) =>
                ns.map((x) => (x.id === node.id ? { ...x, text: e.target.value } : x))
              )
            }
            onBlur={onStopEditing}
            style={{
              width: "100%",
              height: "100%",
              background: "transparent",
              border: "none",
              fontSize: node.fontSize ?? 18,
              fontWeight: 600,
              resize: "none",
              outline: "none",
              userSelect: "text",
            }}
          />
        ) : (
          <div
            style={{
              fontSize: node.fontSize ?? 18,
              fontWeight: 600,
              color: node.textColor ?? "var(--text-primary)",
              whiteSpace: "pre-wrap",
            }}
          >
            {node.text || (isMobileViewer ? "" : "Double-click to edit")}
          </div>
        )}
      </div>
    );
  }

  if (node.type === "stroke") {
    return <FreehandStrokeSvg node={node} />;
  }

  return null;
}
