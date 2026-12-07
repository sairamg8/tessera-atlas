import type React from "react";
import { Plus, RotateCw } from "lucide-react";
import type { CanvasNode } from "../../types/vault";
import type { ResizeDir } from "./useCanvasPointerInteractions";

const RESIZE_DIRS: ResizeDir[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const FLOW_DIRS = ["right", "bottom", "left", "top"] as const;

interface CanvasNodeOverlayHandlesProps {
  node: CanvasNode;
  onStartResize: (e: React.PointerEvent, node: CanvasNode, dir: ResizeDir) => void;
  onStartRotate: (e: React.PointerEvent, node: CanvasNode) => void;
  onSpawnConnectedNode: (node: CanvasNode, dir: (typeof FLOW_DIRS)[number]) => void;
}

export function CanvasNodeOverlayHandles({
  node,
  onStartResize,
  onStartRotate,
  onSpawnConnectedNode,
}: CanvasNodeOverlayHandlesProps) {
  return (
    <>
      {RESIZE_DIRS.map((dir) => {
        const pos: React.CSSProperties = {
          position: "absolute",
          width: 9,
          height: 9,
          borderRadius: 2,
          background: "var(--bg-surface)",
          border: "2px solid var(--accent)",
          zIndex: 10,
          cursor: `${dir}-resize`,
          left: dir.includes("w") ? -5 : dir.includes("e") ? undefined : "calc(50% - 4.5px)",
          right: dir.includes("e") ? -5 : undefined,
          top: dir.includes("n") ? -5 : dir.includes("s") ? undefined : "calc(50% - 4.5px)",
          bottom: dir.includes("s") ? -5 : undefined,
        };
        return <div key={dir} style={pos} onPointerDown={(e) => onStartResize(e, node, dir)} />;
      })}

      {/* Rotation Handle */}
      <button
        onPointerDown={(e) => onStartRotate(e, node)}
        title="Rotate (hold Shift to snap 15°)"
        style={{
          position: "absolute",
          top: -32,
          left: "calc(50% - 10px)",
          width: 20,
          height: 20,
          borderRadius: "50%",
          background: "var(--bg-elevated)",
          border: "1.5px solid var(--accent)",
          color: "var(--accent)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          cursor: "grab",
          zIndex: 12,
          padding: 0,
        }}
      >
        <RotateCw size={10} />
      </button>

      {/* Quick-Flow '+' Auto-Complete Buttons (Shapes, Stickies, Notes) */}
      {(node.type === "shape" || node.type === "sticky" || node.type === "note") && (
        <>
          {FLOW_DIRS.map((dir) => (
            <button
              key={dir}
              onClick={(e) => {
                e.stopPropagation();
                onSpawnConnectedNode(node, dir);
              }}
              title={`Quick-Flow: Spawn connected node (${dir})`}
              style={{
                position: "absolute",
                width: 18,
                height: 18,
                borderRadius: "50%",
                border: "1px solid var(--accent)",
                background: "var(--bg-elevated)",
                color: "var(--accent)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
                padding: 0,
                zIndex: 11,
                opacity: 0.85,
                right: dir === "right" ? -26 : undefined,
                left:
                  dir === "left"
                    ? -26
                    : dir === "top" || dir === "bottom"
                    ? "calc(50% - 9px)"
                    : undefined,
                top:
                  dir === "top"
                    ? -56
                    : dir === "left" || dir === "right"
                    ? "calc(50% - 9px)"
                    : undefined,
                bottom: dir === "bottom" ? -26 : undefined,
              }}
            >
              <Plus size={11} />
            </button>
          ))}
        </>
      )}
    </>
  );
}
