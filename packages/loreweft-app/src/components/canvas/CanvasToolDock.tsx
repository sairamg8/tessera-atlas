import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  Circle,
  Diamond,
  Download,
  Eraser,
  FilePlus2,
  Frame,
  GitBranch,
  Hand,
  Highlighter,
  Image as ImageIcon,
  Maximize2,
  Minus,
  MousePointer2,
  Pencil,
  PenTool,
  Play,
  Plus,
  Redo2,
  Square,
  StickyNote,
  Trash2,
  Triangle,
  Type,
  Undo2,
  Waypoints,
} from "lucide-react";
import { registerLoreweftBackHandler } from "../../lib/backStack";
import { useLoreweftPaneActive } from "../../lib/paneActiveContext";
import { getLoreweftPortalTarget } from "../../lib/portalHost";
import type {
  CanvasBoard,
  ConnectorRouting,
  RenderStyle,
  ShapeKind,
  VaultNote,
} from "../../types/vault";

export type CanvasTool =
  | "select"
  | "pan"
  | "shape"
  | "connector"
  | "pen"
  | "highlighter"
  | "eraser"
  | "text"
  | "frame";

export const CANVAS_PALETTE = [
  { label: "Surface", value: "var(--bg-surface)" },
  { label: "Accent", value: "var(--accent)" },
  { label: "Teal", value: "#2f8f7b" },
  { label: "Amber", value: "#d9934c" },
  { label: "Blue", value: "#4d8bc4" },
  { label: "Rose", value: "#c85d6b" },
  { label: "Sage", value: "#5b9a68" },
  { label: "Violet", value: "#8668c7" },
];

export const FRAME_PRESETS = [
  { label: "Slide 16:9", w: 1280, h: 720 },
  { label: "Slide 4:3", w: 1024, h: 768 },
  { label: "Square 1:1", w: 800, h: 800 },
  { label: "Wide 2:1", w: 1200, h: 600 },
];

interface CanvasToolDockProps {
  tool: CanvasTool;
  setTool: (t: CanvasTool) => void;
  shapeKind: ShapeKind;
  setShapeKind: (k: ShapeKind) => void;
  renderStyle: RenderStyle;
  setRenderStyle: (s: RenderStyle) => void;
  connectorRouting: ConnectorRouting;
  setConnectorRouting: (r: ConnectorRouting) => void;
  penColor: string;
  setPenColor: (c: string) => void;
  penWidth: number;
  setPenWidth: (w: number) => void;
  zoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomReset: () => void;
  onFitScreen: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  notes: VaultNote[];
  onAddNoteCard: (noteId: string) => void;
  onAddSticky: () => void;
  onAddFramePreset: (label: string, w: number, h: number) => void;
  onAddMindmap: () => void;
  frameCount: number;
  onStartPresentation: () => void;
  onExportCanvas: () => void;
  onExportSvg: () => void;
  onExportPng: () => void;
  boards: CanvasBoard[];
  activeBoardId: string;
  onSwitchBoard: (id: string) => void;
  onCreateBoard: () => void;
  onRenameBoard: (id: string, name: string) => void;
  onDeleteBoard: (id: string) => void;
  onImportMedia: () => void;
}

export function CanvasToolDock({
  tool,
  setTool,
  shapeKind,
  setShapeKind,
  renderStyle,
  setRenderStyle,
  connectorRouting,
  setConnectorRouting,
  penColor,
  setPenColor,
  penWidth,
  setPenWidth,
  zoom,
  onZoomIn,
  onZoomOut,
  onZoomReset,
  onFitScreen,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  notes,
  onAddNoteCard,
  onAddSticky,
  onAddFramePreset,
  onAddMindmap,
  frameCount,
  onStartPresentation,
  onExportCanvas,
  onExportSvg,
  onExportPng,
  boards,
  activeBoardId,
  onSwitchBoard,
  onCreateBoard,
  onRenameBoard,
  onDeleteBoard,
  onImportMedia,
}: CanvasToolDockProps) {
  const isPaneActive = useLoreweftPaneActive();
  const [openMenu, setOpenMenu] = useState<
    null | "shape" | "connector" | "pen" | "note" | "frame" | "export"
  >(null);
  const [editingBoard, setEditingBoard] = useState<{ id: string; name: string } | null>(null);
  const [confirmDeleteBoard, setConfirmDeleteBoard] = useState<CanvasBoard | null>(null);

  useEffect(() => {
    if (!editingBoard && !confirmDeleteBoard && !openMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setEditingBoard(null);
        setConfirmDeleteBoard(null);
        setOpenMenu(null);
      }
    };
    if (isPaneActive) {
      window.addEventListener("keydown", onKey);
    }
    const offModalBack = editingBoard || confirmDeleteBoard
      ? registerLoreweftBackHandler(() => {
          if (confirmDeleteBoard) {
            setConfirmDeleteBoard(null);
            return true;
          }
          if (editingBoard) {
            setEditingBoard(null);
            return true;
          }
          return false;
        }, 30)
      : undefined;
    const offMenuBack = openMenu
      ? registerLoreweftBackHandler(() => {
          setOpenMenu(null);
          return true;
        }, 20)
      : undefined;
    return () => {
      if (isPaneActive) {
        window.removeEventListener("keydown", onKey);
      }
      offModalBack?.();
      offMenuBack?.();
    };
  }, [isPaneActive, editingBoard, confirmDeleteBoard, openMenu]);

  const activeBoard = boards.find((b) => b.id === activeBoardId) ?? boards[0];

  const toggleMenu = (m: "shape" | "connector" | "pen" | "note" | "frame" | "export") =>
    setOpenMenu((prev) => (prev === m ? null : m));

  return (
    <>
      {/* Responsive Top Canvas Bars (wrap cleanly on mobile without overlapping) */}
      <div className="canvas-top-wrap">
        {/* Top-Left Multi-Canvas Board Switcher */}
        <div className="canvas-toolbar canvas-top-pill">
          <select
            value={activeBoardId}
            onChange={(e) => onSwitchBoard(e.target.value)}
            style={{
              background: "transparent",
              border: "none",
              fontWeight: 600,
              fontSize: "var(--fs-secondary)",
              outline: "none",
              cursor: "pointer",
              maxWidth: 130,
            }}
          >
            {boards.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
          {activeBoard && (
            <button
              className="icon-btn"
              onClick={() => setEditingBoard({ id: activeBoard.id, name: activeBoard.name })}
              title="Rename Current Board"
            >
              <Pencil size={12} />
            </button>
          )}
          <button className="icon-btn" onClick={onCreateBoard} title="New Canvas Board">
            <Plus size={13} />
          </button>
          {boards.length > 1 && activeBoard && (
            <button
              className="icon-btn"
              onClick={() => setConfirmDeleteBoard(activeBoard)}
              title="Delete Current Board"
            >
              <Trash2 size={12} />
            </button>
          )}
        </div>

        {/* Top-Right Viewport, Undo/Redo, Present & Export */}
        <div className="canvas-toolbar canvas-top-pill">
          <button className="icon-btn" disabled={!canUndo} onClick={onUndo} title="Undo (Ctrl/⌘Z)">
            <Undo2 size={14} style={{ opacity: canUndo ? 1 : 0.35 }} />
          </button>
          <button className="icon-btn" disabled={!canRedo} onClick={onRedo} title="Redo (Ctrl/⌘Shift+Z)">
            <Redo2 size={14} style={{ opacity: canRedo ? 1 : 0.35 }} />
          </button>
          <span style={{ width: 1, height: 16, background: "var(--border-subtle)", margin: "0 2px" }} />
          <button className="icon-btn" onClick={onZoomOut} title="Zoom Out (Ctrl/⌘-)">
            <Minus size={13} />
          </button>
          <button
            className="icon-btn"
            onClick={onZoomReset}
            title="Reset to 100% (Alt+0)"
            style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-meta)", minWidth: 42 }}
          >
            {Math.round(zoom * 100)}%
          </button>
          <button className="icon-btn" onClick={onZoomIn} title="Zoom In (Ctrl/⌘+)">
            <Plus size={13} />
          </button>
          <button className="icon-btn" onClick={onFitScreen} title="Fit to Screen (Alt+1)">
            <Maximize2 size={13} />
          </button>

          {frameCount > 0 && (
            <>
              <span style={{ width: 1, height: 16, background: "var(--border-subtle)", margin: "0 2px" }} />
              <button
                className="icon-btn bordered"
                onClick={onStartPresentation}
                title={`Present ${frameCount} Frame(s)`}
                aria-label="Present"
                style={{ color: "var(--accent)", borderColor: "var(--accent)" }}
              >
                <Play size={13} />
                <span className="canvas-btn-label">Present</span>
              </button>
            </>
          )}

          <div style={{ position: "relative" }}>
            <button
              className="icon-btn bordered"
              onClick={() => toggleMenu("export")}
              title="Export Canvas (.canvas, PNG, SVG)"
              aria-label="Export"
            >
              <Download size={14} />
              <span className="canvas-btn-label">Export</span>
            </button>
            {openMenu === "export" && (
              <div
                className="affine-floating-menu"
                style={{ position: "absolute", top: 34, right: 0, width: 185, padding: 5, zIndex: 50 }}
              >
                <button
                  className="affine-menu-item"
                  onClick={() => {
                    onExportCanvas();
                    setOpenMenu(null);
                  }}
                >
                  <Download size={13} /> JSON Canvas (.canvas)
                </button>
                <button
                  className="affine-menu-item"
                  onClick={() => {
                    onExportSvg();
                    setOpenMenu(null);
                  }}
                >
                  <ImageIcon size={13} /> Export SVG Vector
                </button>
                <button
                  className="affine-menu-item"
                  onClick={() => {
                    onExportPng();
                    setOpenMenu(null);
                  }}
                >
                  <ImageIcon size={13} /> Export PNG Image
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Active Bottom Dock Submenu (rendered outside scrollable dock so it is never clipped) */}
      {openMenu && openMenu !== "export" && (
        <div
          className="affine-floating-menu canvas-dock-submenu"
          style={{
            position: "absolute",
            bottom: 76,
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 35,
            maxWidth: "calc(100vw - 24px)",
            padding: 8,
          }}
        >
          {openMenu === "shape" && (
            <div style={{ width: 224, display: "grid", gap: 8 }}>
              <div style={{ display: "flex", gap: 4, justifyContent: "space-between" }}>
                {(
                  [
                    { id: "rect", label: "Square", Icon: Square },
                    { id: "roundedRect", label: "Rounded", Icon: Square },
                    { id: "ellipse", label: "Ellipse", Icon: Circle },
                    { id: "diamond", label: "Diamond", Icon: Diamond },
                    { id: "triangle", label: "Triangle", Icon: Triangle },
                  ] as const
                ).map(({ id, label, Icon }) => (
                  <button
                    key={id}
                    className={`icon-btn ${shapeKind === id ? "active" : ""}`}
                    onClick={() => {
                      setShapeKind(id);
                      setTool("shape");
                    }}
                    title={label}
                    style={{
                      flex: 1,
                      height: 32,
                      borderRadius: id === "roundedRect" ? 10 : 6,
                    }}
                  >
                    <Icon size={14} />
                  </button>
                ))}
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                {(["general", "scribbled"] as const).map((s) => (
                  <button
                    key={s}
                    className={`icon-btn bordered ${renderStyle === s ? "active" : ""}`}
                    style={{ flex: 1, height: 28, fontSize: "var(--text-meta)" }}
                    onClick={() => setRenderStyle(s)}
                  >
                    {s === "general" ? "General" : "Scribbled"}
                  </button>
                ))}
              </div>
            </div>
          )}

          {openMenu === "connector" && (
            <div style={{ width: 210, display: "flex", gap: 4 }}>
              {(["curve", "elbowed", "straight"] as const).map((r) => (
                <button
                  key={r}
                  className={`icon-btn bordered ${connectorRouting === r ? "active" : ""}`}
                  style={{ flex: 1, height: 28, fontSize: "var(--text-meta)", textTransform: "capitalize" }}
                  onClick={() => {
                    setConnectorRouting(r);
                    setTool("connector");
                    setOpenMenu(null);
                  }}
                >
                  {r}
                </button>
              ))}
            </div>
          )}

          {openMenu === "pen" && (
            <div style={{ width: 220, display: "grid", gap: 8 }}>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {CANVAS_PALETTE.slice(1).map((c) => (
                  <button
                    key={c.value}
                    onClick={() => setPenColor(c.value)}
                    title={c.label}
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: "50%",
                      background: c.value,
                      border: penColor === c.value ? "2px solid var(--text-primary)" : "1px solid var(--border-subtle)",
                      cursor: "pointer",
                    }}
                  />
                ))}
              </div>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "var(--text-meta)", color: "var(--text-secondary)" }}>
                <span>Width</span>
                <input
                  type="range"
                  min={2}
                  max={18}
                  value={penWidth}
                  onChange={(e) => setPenWidth(Number(e.target.value))}
                  style={{ flex: 1, accentColor: "var(--accent)" }}
                />
                <span style={{ fontFamily: "var(--font-mono)", width: 24 }}>{penWidth}</span>
              </label>
            </div>
          )}

          {openMenu === "note" && (
            <div style={{ width: 230, maxHeight: 240, overflowY: "auto", display: "grid", gap: 2 }}>
              <button
                className="affine-menu-item"
                onClick={() => {
                  onAddSticky();
                  setOpenMenu(null);
                }}
              >
                <StickyNote size={13} style={{ color: "var(--status-warn)" }} />
                <span>New Sticky Card</span>
              </button>
              <div style={{ height: 1, background: "var(--border-subtle)", margin: "4px 0" }} />
              <div style={{ fontSize: "var(--text-micro)", fontWeight: 600, color: "var(--text-muted)", padding: "2px 8px" }}>
                LIVE VAULT NOTES
              </div>
              {notes.filter((n) => !n.trashedAt).map((n) => (
                <button
                  key={n.id}
                  className="affine-menu-item"
                  onClick={() => {
                    onAddNoteCard(n.id);
                    setOpenMenu(null);
                  }}
                >
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {n.title || "Untitled Note"}
                  </span>
                </button>
              ))}
            </div>
          )}

          {openMenu === "frame" && (
            <div style={{ width: 195, display: "grid", gap: 2 }}>
              <div style={{ fontSize: "var(--text-micro)", fontWeight: 600, color: "var(--text-muted)", padding: "2px 8px" }}>
                SLIDE FRAME PRESETS
              </div>
              {FRAME_PRESETS.map((fp) => (
                <button
                  key={fp.label}
                  className="affine-menu-item"
                  onClick={() => {
                    onAddFramePreset(fp.label, fp.w, fp.h);
                    setTool("select");
                    setOpenMenu(null);
                  }}
                >
                  <span>{fp.label}</span>
                  <span style={{ marginLeft: "auto", fontSize: "var(--text-micro)", color: "var(--text-muted)" }}>
                    {fp.w}×{fp.h}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Bottom Floating AFFiNE-Style Tool Dock */}
      <div
        className="canvas-toolbar canvas-bottom-dock"
        style={{
          position: "absolute",
          bottom: 14,
          left: "50%",
          transform: "translateX(-50%)",
          zIndex: 26,
          display: "flex",
          alignItems: "center",
          gap: 3,
          padding: "5px 8px",
          borderRadius: 13,
          background: "var(--bg-elevated)",
          border: "1px solid var(--border-subtle)",
          boxShadow: "var(--shadow-lg)",
          maxWidth: "calc(100vw - 20px)",
          overflowX: "auto",
        }}
      >
        {/* Select & Hand */}
        <button
          className={`icon-btn ${tool === "select" ? "active" : ""}`}
          onClick={() => {
            setTool("select");
            setOpenMenu(null);
          }}
          title="Select & Marquee (V)"
        >
          <MousePointer2 size={15} />
        </button>
        <button
          className={`icon-btn ${tool === "pan" ? "active" : ""}`}
          onClick={() => {
            setTool("pan");
            setOpenMenu(null);
          }}
          title="Hand / Pan (H or hold Space)"
        >
          <Hand size={15} />
        </button>

        <span className="canvas-dock-sep" style={{ width: 1, height: 18, background: "var(--border-subtle)", margin: "0 3px", flexShrink: 0 }} />

        {/* Shapes */}
        <button
          className={`icon-btn ${tool === "shape" ? "active" : ""}`}
          onClick={() => {
            setTool("shape");
            toggleMenu("shape");
          }}
          title="Shape Tool (S) — drag on canvas to create"
        >
          <Square size={15} />
        </button>

        {/* Connectors */}
        <button
          className={`icon-btn ${tool === "connector" ? "active" : ""}`}
          onClick={() => {
            setTool("connector");
            toggleMenu("connector");
          }}
          title="Connector Tool (C) — click two nodes to connect"
        >
          <Waypoints size={15} />
        </button>

        {/* Pen, Highlighter, Eraser */}
        <button
          className={`icon-btn ${tool === "pen" ? "active" : ""}`}
          onClick={() => {
            setTool("pen");
            toggleMenu("pen");
          }}
          title="Freehand Pen (P)"
        >
          <PenTool size={15} />
        </button>

        <button
          className={`icon-btn ${tool === "highlighter" ? "active" : ""}`}
          onClick={() => {
            setTool("highlighter");
            setOpenMenu(null);
          }}
          title="Highlighter (Shift+P)"
        >
          <Highlighter size={15} />
        </button>

        <button
          className={`icon-btn ${tool === "eraser" ? "active" : ""}`}
          onClick={() => {
            setTool("eraser");
            setOpenMenu(null);
          }}
          title="Object Eraser (E) — drag over strokes/shapes to erase"
        >
          <Eraser size={15} />
        </button>

        <span className="canvas-dock-sep" style={{ width: 1, height: 18, background: "var(--border-subtle)", margin: "0 3px", flexShrink: 0 }} />

        {/* Text */}
        <button
          className={`icon-btn ${tool === "text" ? "active" : ""}`}
          onClick={() => {
            setTool("text");
            setOpenMenu(null);
          }}
          title="Standalone Text (T) — click canvas to type"
        >
          <Type size={15} />
        </button>

        {/* Note Card & Sticky */}
        <button
          className="icon-btn"
          onClick={() => toggleMenu("note")}
          title="Insert Live Note Card or Sticky (N)"
        >
          <FilePlus2 size={15} />
        </button>

        {/* Insert Image / Attachment */}
        <button
          className="icon-btn"
          onClick={() => {
            onImportMedia();
            setOpenMenu(null);
          }}
          title="Upload Image or Attachment to Canvas"
        >
          <ImageIcon size={15} />
        </button>

        {/* Frame / Slide */}
        <button
          className={`icon-btn ${tool === "frame" ? "active" : ""}`}
          onClick={() => {
            setTool("frame");
            toggleMenu("frame");
          }}
          title="Frame / Slide (F)"
        >
          <Frame size={15} />
        </button>

        {/* Quick Mindmap */}
        <button
          className="icon-btn"
          onClick={() => {
            onAddMindmap();
            setOpenMenu(null);
          }}
          title="Insert Mindmap Branch (Tab child · Enter sibling)"
        >
          <GitBranch size={15} />
        </button>
      </div>

      {editingBoard &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="lw-modal-backdrop" onClick={() => setEditingBoard(null)}>
            <form
              className="lw-modal-card"
              style={{ maxWidth: 380 }}
              onClick={(e) => e.stopPropagation()}
              onSubmit={(e) => {
                e.preventDefault();
                if (editingBoard.name.trim()) {
                  onRenameBoard(editingBoard.id, editingBoard.name.trim());
                }
                setEditingBoard(null);
              }}
            >
              <div className="lw-sheet-handle" aria-hidden="true" />
              <div className="lw-modal-title">Rename Canvas Board</div>
              <input
                autoFocus
                className="lw-input"
                value={editingBoard.name}
                onChange={(e) => setEditingBoard({ ...editingBoard, name: e.target.value })}
                placeholder="Board name..."
              />
              <div className="lw-modal-actions">
                <button type="button" className="icon-btn bordered" onClick={() => setEditingBoard(null)}>
                  Cancel
                </button>
                <button
                  type="submit"
                  className="icon-btn bordered"
                  style={{ background: "var(--accent)", color: "var(--accent-fg)", borderColor: "var(--accent)" }}
                >
                  Save Name
                </button>
              </div>
            </form>
          </div>,
          getLoreweftPortalTarget()
        )}

      {confirmDeleteBoard &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="lw-modal-backdrop" onClick={() => setConfirmDeleteBoard(null)}>
            <div className="lw-modal-card" style={{ maxWidth: 400 }} onClick={(e) => e.stopPropagation()}>
              <div className="lw-sheet-handle" aria-hidden="true" />
              <div className="lw-modal-title">Delete Canvas Board?</div>
              <p className="lw-modal-copy">
                Delete board <strong>{confirmDeleteBoard.name}</strong> ({confirmDeleteBoard.nodes.length} items)? This cannot be undone.
              </p>
              <div className="lw-modal-actions">
                <button type="button" className="icon-btn bordered" onClick={() => setConfirmDeleteBoard(null)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="icon-btn bordered"
                  style={{ color: "var(--status-warn)", borderColor: "var(--status-warn)" }}
                  onClick={() => {
                    onDeleteBoard(confirmDeleteBoard.id);
                    setConfirmDeleteBoard(null);
                  }}
                >
                  Delete Board
                </button>
              </div>
            </div>
          </div>,
          getLoreweftPortalTarget()
        )}
    </>
  );
}
