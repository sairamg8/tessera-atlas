import { useCallback, useRef, useState, type MutableRefObject } from "react";
import type { Editor } from "@tiptap/react";

export function useBlockGutter(
  editor: Editor | null,
  editorWrapRef: MutableRefObject<HTMLDivElement | null>
) {
  const [gutterTop, setGutterTop] = useState<number | null>(null);
  const [blockMenuOpen, setBlockMenuOpen] = useState(false);
  const hoveredBlockPos = useRef<number | null>(null);

  const handleMouseMove = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (!editor || editor.isDestroyed || !editorWrapRef.current || blockMenuOpen) return;
      const pmDom = editor.view.dom;
      const wrapRect = editorWrapRef.current.getBoundingClientRect();
      const children = Array.from(pmDom.children) as HTMLElement[];
      for (const child of children) {
        const rect = child.getBoundingClientRect();
        if (e.clientY >= rect.top - 4 && e.clientY <= rect.bottom + 4) {
          setGutterTop(rect.top - wrapRect.top + 3);
          try {
            hoveredBlockPos.current = editor.view.posAtDOM(child, 0);
          } catch {
            hoveredBlockPos.current = null;
          }
          return;
        }
      }
    },
    [editor, editorWrapRef, blockMenuOpen]
  );

  const getHoveredBlockBounds = () => {
    if (!editor) return null;
    const pos = hoveredBlockPos.current ?? editor.state.selection.from;
    const safePos = Math.max(0, Math.min(pos, editor.state.doc.content.size));
    const $pos = editor.state.doc.resolve(safePos);
    if ($pos.depth < 1) return null;
    return {
      from: $pos.before(1),
      to: $pos.after(1),
      index: $pos.index(0),
      node: $pos.node(1),
    };
  };

  const insertBlockAndSlash = () => {
    if (!editor) return;
    const bounds = getHoveredBlockBounds();
    const insertAt = bounds ? bounds.to : editor.state.doc.content.size;
    editor
      .chain()
      .focus()
      .insertContentAt(insertAt, { type: "paragraph", content: [{ type: "text", text: "/" }] })
      .setTextSelection(insertAt + 2)
      .run();
    setBlockMenuOpen(false);
  };

  const duplicateHoveredBlock = () => {
    if (!editor) return;
    const bounds = getHoveredBlockBounds();
    if (!bounds) return;
    editor.chain().focus().insertContentAt(bounds.to, bounds.node.toJSON()).run();
    setBlockMenuOpen(false);
  };

  const deleteHoveredBlock = () => {
    if (!editor) return;
    const bounds = getHoveredBlockBounds();
    if (!bounds) return;
    editor.chain().focus().deleteRange({ from: bounds.from, to: bounds.to }).run();
    setBlockMenuOpen(false);
  };

  const moveHoveredBlock = (direction: -1 | 1) => {
    if (!editor) return;
    const bounds = getHoveredBlockBounds();
    if (!bounds) return;
    const doc = editor.state.doc;
    const targetIndex = bounds.index + direction;
    if (targetIndex < 0 || targetIndex >= doc.childCount) return;

    const json = bounds.node.toJSON();
    const tr = editor.state.tr;
    if (direction === -1) {
      let prevStart = 0;
      for (let i = 0; i < targetIndex; i++) prevStart += doc.child(i).nodeSize;
      tr.delete(bounds.from, bounds.to);
      tr.insert(prevStart, editor.schema.nodeFromJSON(json));
    } else {
      const nextNode = doc.child(targetIndex);
      const insertPos = bounds.to + nextNode.nodeSize - bounds.node.nodeSize;
      tr.delete(bounds.from, bounds.to);
      tr.insert(insertPos, editor.schema.nodeFromJSON(json));
    }
    editor.view.dispatch(tr);
    setBlockMenuOpen(false);
  };

  const turnHoveredBlockInto = (
    type: "paragraph" | "h1" | "h2" | "todo" | "bullet" | "code"
  ) => {
    if (!editor) return;
    const bounds = getHoveredBlockBounds();
    if (!bounds || bounds.node.isAtom) {
      setBlockMenuOpen(false);
      return;
    }
    const targetPos = Math.min(bounds.from + 1, editor.state.doc.content.size);
    const chain = editor.chain().focus().setTextSelection(targetPos);
    if (type === "paragraph") chain.setParagraph().run();
    else if (type === "h1") chain.setHeading({ level: 1 }).run();
    else if (type === "h2") chain.setHeading({ level: 2 }).run();
    else if (type === "todo") chain.toggleTaskList().run();
    else if (type === "bullet") chain.toggleBulletList().run();
    else if (type === "code") chain.toggleCodeBlock().run();
    setBlockMenuOpen(false);
  };

  return {
    gutterTop,
    setGutterTop,
    blockMenuOpen,
    setBlockMenuOpen,
    handleMouseMove,
    insertBlockAndSlash,
    duplicateHoveredBlock,
    deleteHoveredBlock,
    moveHoveredBlock,
    turnHoveredBlockInto,
  };
}
