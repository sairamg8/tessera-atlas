import type { Editor } from "@tiptap/react";
import { ArrowDown, ArrowUp, Copy, GripVertical, Plus, Trash2 } from "lucide-react";
import type { CalloutKind } from "./CalloutExtension";

const CALLOUT_KINDS: CalloutKind[] = ["tip", "note", "info", "warning", "danger"];

interface EditorContextBarsProps {
  editor: Editor;
  inTable: boolean;
  inCallout: boolean;
  activeCalloutKind: CalloutKind;
}

export function EditorContextBars({
  editor,
  inTable,
  inCallout,
  activeCalloutKind,
}: EditorContextBarsProps) {
  return (
    <>
      {inTable && (
        <div
          onMouseDown={(e) => e.preventDefault()}
          style={{
            display: "flex",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 4,
            padding: "6px 10px",
            marginBottom: 12,
            borderRadius: 9,
            background: "var(--bg-elevated)",
            border: "1px solid var(--border-subtle)",
            fontSize: "var(--text-meta)",
          }}
        >
          <span style={{ color: "var(--text-muted)", fontWeight: 600, marginRight: 4 }}>Table:</span>
          <button type="button" className="icon-btn bordered" style={{ minHeight: 32, fontSize: "var(--text-micro)" }} onClick={() => editor.chain().focus().addRowAfter().run()}>
            + Row
          </button>
          <button type="button" className="icon-btn bordered" style={{ minHeight: 32, fontSize: "var(--text-micro)" }} onClick={() => editor.chain().focus().deleteRow().run()}>
            - Row
          </button>
          <button type="button" className="icon-btn bordered" style={{ minHeight: 32, fontSize: "var(--text-micro)" }} onClick={() => editor.chain().focus().addColumnAfter().run()}>
            + Col
          </button>
          <button type="button" className="icon-btn bordered" style={{ minHeight: 32, fontSize: "var(--text-micro)" }} onClick={() => editor.chain().focus().deleteColumn().run()}>
            - Col
          </button>
          <button type="button" className="icon-btn bordered" style={{ minHeight: 32, fontSize: "var(--text-micro)" }} onClick={() => editor.chain().focus().toggleHeaderRow().run()}>
            Header
          </button>
          <button
            type="button"
            className="icon-btn bordered"
            style={{ minHeight: 32, fontSize: "var(--text-micro)", color: "var(--status-warn)" }}
            onClick={() => editor.chain().focus().deleteTable().run()}
          >
            Delete Table
          </button>
        </div>
      )}

      {inCallout && (
        <div
          onMouseDown={(e) => e.preventDefault()}
          style={{
            display: "flex",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 5,
            padding: "5px 10px",
            marginBottom: 12,
            borderRadius: 9,
            background: "var(--bg-elevated)",
            border: "1px solid var(--border-subtle)",
            fontSize: "var(--text-meta)",
          }}
        >
          <span style={{ color: "var(--text-muted)", fontWeight: 600 }}>Callout Type:</span>
          {CALLOUT_KINDS.map((k) => (
            <button
              type="button"
              key={k}
              className={`icon-btn bordered ${activeCalloutKind === k ? "active" : ""}`}
              style={{ minHeight: 32, fontSize: "var(--text-micro)", textTransform: "capitalize" }}
              onClick={() => editor.chain().focus().updateAttributes("callout", { kind: k }).run()}
            >
              {k}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

interface BlockGutterMenuProps {
  gutterTop: number;
  blockMenuOpen: boolean;
  onToggleMenu: () => void;
  onInsertBlockAndSlash: () => void;
  onMoveBlock: (dir: -1 | 1) => void;
  onDuplicateBlock: () => void;
  onTurnBlockInto: (type: "paragraph" | "h1" | "h2" | "todo" | "bullet" | "code") => void;
  onDeleteBlock: () => void;
}

export function BlockGutterMenu({
  gutterTop,
  blockMenuOpen,
  onToggleMenu,
  onInsertBlockAndSlash,
  onMoveBlock,
  onDuplicateBlock,
  onTurnBlockInto,
  onDeleteBlock,
}: BlockGutterMenuProps) {
  return (
    <div
      className="affine-block-gutter"
      style={{ top: gutterTop }}
      onMouseDown={(e) => e.preventDefault()}
    >
      <button
        type="button"
        className="affine-gutter-btn"
        title="Insert block below (/)"
        onClick={onInsertBlockAndSlash}
      >
        <Plus size={14} />
      </button>
      <button
        type="button"
        className="affine-gutter-btn"
        title="Block actions (Move, Duplicate, Turn into, Delete)"
        onClick={onToggleMenu}
      >
        <GripVertical size={14} />
      </button>

      {blockMenuOpen && (
        <div
          className="affine-floating-menu"
          style={{
            position: "absolute",
            top: 26,
            left: 0,
            width: 196,
            padding: 6,
            zIndex: 70,
          }}
        >
          <button type="button" className="affine-menu-item" onClick={() => onMoveBlock(-1)}>
            <ArrowUp size={13} /> <span style={{ fontSize: "var(--text-meta)" }}>Move Up</span>
          </button>
          <button type="button" className="affine-menu-item" onClick={() => onMoveBlock(1)}>
            <ArrowDown size={13} /> <span style={{ fontSize: "var(--text-meta)" }}>Move Down</span>
          </button>
          <button type="button" className="affine-menu-item" onClick={onDuplicateBlock}>
            <Copy size={13} /> <span style={{ fontSize: "var(--text-meta)" }}>Duplicate</span>
          </button>
          <div style={{ height: 1, background: "var(--border-subtle)", margin: "4px 0" }} />
          <div style={{ padding: "2px 8px", fontSize: "var(--text-micro)", color: "var(--text-muted)", textTransform: "uppercase" }}>
            Turn Into
          </div>
          <button type="button" className="affine-menu-item" onClick={() => onTurnBlockInto("paragraph")}>
            <span style={{ fontSize: "var(--text-meta)" }}>Text</span>
          </button>
          <button type="button" className="affine-menu-item" onClick={() => onTurnBlockInto("h1")}>
            <span style={{ fontSize: "var(--text-meta)" }}>Heading 1</span>
          </button>
          <button type="button" className="affine-menu-item" onClick={() => onTurnBlockInto("h2")}>
            <span style={{ fontSize: "var(--text-meta)" }}>Heading 2</span>
          </button>
          <button type="button" className="affine-menu-item" onClick={() => onTurnBlockInto("todo")}>
            <span style={{ fontSize: "var(--text-meta)" }}>To-do List</span>
          </button>
          <button type="button" className="affine-menu-item" onClick={() => onTurnBlockInto("bullet")}>
            <span style={{ fontSize: "var(--text-meta)" }}>Bulleted List</span>
          </button>
          <button type="button" className="affine-menu-item" onClick={() => onTurnBlockInto("code")}>
            <span style={{ fontSize: "var(--text-meta)" }}>Code Block</span>
          </button>
          <div style={{ height: 1, background: "var(--border-subtle)", margin: "4px 0" }} />
          <button type="button" className="affine-menu-item" onClick={onDeleteBlock} style={{ color: "var(--status-warn)" }}>
            <Trash2 size={13} /> <span style={{ fontSize: "var(--text-meta)" }}>Delete Block</span>
          </button>
        </div>
      )}
    </div>
  );
}
