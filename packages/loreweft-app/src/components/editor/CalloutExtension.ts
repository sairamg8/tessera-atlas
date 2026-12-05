import { mergeAttributes, Node } from "@tiptap/core";

export type CalloutKind = "tip" | "note" | "info" | "warning" | "danger";

export interface CalloutAttributes {
  kind: CalloutKind;
}

export const Callout = Node.create({
  name: "callout",
  group: "block",
  content: "block+",
  defining: true,

  addAttributes() {
    return {
      kind: {
        default: "tip",
        parseHTML: (el) => (el.getAttribute("data-callout") as CalloutKind) || "tip",
        renderHTML: (attrs) => ({ "data-callout": attrs.kind }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-callout]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes({ class: "affine-callout" }, HTMLAttributes), 0];
  },
});
