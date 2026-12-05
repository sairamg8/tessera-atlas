import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

const wikilinkPluginKey = new PluginKey("loreweftWikilinkDecorations");

/**
 * Decorates all `[[Note]]`, `[[Note|Alias]]`, and `[[Note#Heading]]` spans outside code blocks
 * with `.wikilink` and `data-wikilink-target` so every link is visually distinct and directly clickable.
 */
export const WikilinkDecorator = Extension.create({
  name: "wikilinkDecorator",

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: wikilinkPluginKey,
        props: {
          decorations(state) {
            const decorations: Decoration[] = [];
            const regex = /\[\[([^\]|#\n]+)(?:#[^\]|\n]+)?(?:\|[^\]\n]+)?\]\]/g;

            state.doc.descendants((node, pos) => {
              if (node.type.name === "codeBlock") return false;
              if (!node.isText || !node.text) return true;
              if (node.marks.some((m) => m.type.name === "code")) return true;

              regex.lastIndex = 0;
              let match: RegExpExecArray | null;
              while ((match = regex.exec(node.text)) !== null) {
                if (match.index > 0 && node.text[match.index - 1] === "!") {
                  continue;
                }
                const start = pos + match.index;
                const end = start + match[0].length;
                const target = match[1].trim();
                if (target) {
                  decorations.push(
                    Decoration.inline(start, end, {
                      class: "wikilink",
                      "data-wikilink-target": target,
                      title: `Open "${target}"`,
                    })
                  );
                }
              }
              return true;
            });

            return DecorationSet.create(state.doc, decorations);
          },
        },
      }),
    ];
  },
});
