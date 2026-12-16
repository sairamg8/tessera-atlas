import { useCallback, useMemo } from "react";
import { Node, mergeAttributes } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { createDefaultDatabase, type DbModel } from "../../../lib/databaseModel";
import { DatabaseBlockView } from "./DatabaseBlockView";

function parseModel(raw: unknown): DbModel | null {
  try {
    const m = JSON.parse(String(raw ?? "")) as DbModel;
    return m && Array.isArray(m.columns) && Array.isArray(m.rows) ? m : null;
  } catch {
    return null;
  }
}

function DatabaseNodeView({ node, updateAttributes, deleteNode, selected, editor }: NodeViewProps) {
  const raw = node.attrs.model;
  const model = useMemo(() => parseModel(raw), [raw]);
  const onChange = useCallback(
    (next: DbModel) => updateAttributes({ model: JSON.stringify(next) }),
    [updateAttributes]
  );

  return (
    <NodeViewWrapper
      className={`lw-db-node${selected ? " is-selected" : ""}`}
      contentEditable={false}
    >
      {model ? (
        <DatabaseBlockView model={model} onChange={onChange} onDelete={deleteNode} editable={editor.isEditable} />
      ) : (
        <div className="lw-db-broken">This database could not be read. Its Markdown is kept unchanged on disk.</div>
      )}
    </NodeViewWrapper>
  );
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    databaseBlock: {
      insertDatabase: () => ReturnType;
    };
  }
}

/**
 * AFFiNE-style database inside a note. One atom node whose `model` attribute
 * holds the whole database as JSON; Markdown I/O lives in lib/databaseMarkdown.
 */
export const DatabaseBlock = Node.create({
  name: "databaseBlock",
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    return { model: { default: "" } };
  },

  parseHTML() {
    return [
      {
        tag: "div[data-loreweft-db]",
        getAttrs: (el) => ({ model: (el as HTMLElement).getAttribute("data-loreweft-db") || "" }),
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    const { model, ...rest } = HTMLAttributes;
    return ["div", mergeAttributes(rest, { "data-loreweft-db": model })];
  },

  addCommands() {
    return {
      insertDatabase:
        () =>
        ({ commands }) =>
          commands.insertContent({ type: this.name, attrs: { model: JSON.stringify(createDefaultDatabase()) } }),
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(DatabaseNodeView, {
      // Let inputs, selects and buttons inside the block work normally.
      stopEvent: ({ event }) => {
        const target = event.target as HTMLElement | null;
        if (!target?.closest) return false;
        if (event.type.startsWith("drag") || event.type === "drop") return !!target.closest("[data-db-dnd]");
        return !!target.closest("[data-db-interactive]");
      },
      ignoreMutation: () => true,
    });
  },
});
