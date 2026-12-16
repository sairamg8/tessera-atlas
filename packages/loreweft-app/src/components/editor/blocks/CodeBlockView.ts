/**
 * Code block with a toolbar and a line-number gutter (AFFiNE parity item 3d).
 *
 *   div.lw-code
 *     div.lw-code__bar   (not editable) language <select> + Copy button
 *     div.lw-code__body
 *       div.lw-code__gutter (not editable) 1..n, shown only when the editor
 *                            root has .lw-code-lines (Settings > Editor)
 *       pre > code         the editable text (contentDOM)
 *
 * Changing the language rewrites only the node's `language` attribute, which
 * is the ``` fence info in the note. Line numbers are display only.
 */
import CodeBlock from "@tiptap/extension-code-block";
import type { Node as PMNode } from "@tiptap/pm/model";
import { languageOptions } from "./codeLanguages.ts";

export function lineCount(text: string): number {
  return text.split("\n").length;
}

function fillSelect(select: HTMLSelectElement, language: string): void {
  const opts = languageOptions(language);
  if (select.options.length !== opts.length) {
    select.replaceChildren(
      ...opts.map((o) => {
        const el = document.createElement("option");
        el.value = o.value;
        el.textContent = o.label;
        return el;
      })
    );
  }
  select.value = language;
}

function fillGutter(gutter: HTMLElement, n: number): void {
  if (gutter.childElementCount === n) return;
  const frag = document.createDocumentFragment();
  for (let i = 1; i <= n; i++) {
    const row = document.createElement("span");
    row.textContent = String(i);
    frag.append(row);
  }
  gutter.replaceChildren(frag);
}

export const CodeBlockWithBar = CodeBlock.extend({
  addNodeView() {
    return ({ node, getPos, editor }) => {
      let current: PMNode = node;
      const dom = document.createElement("div");
      dom.className = "lw-code";

      const bar = document.createElement("div");
      bar.className = "lw-code__bar";
      bar.contentEditable = "false";

      const select = document.createElement("select");
      select.className = "lw-code__lang";
      select.setAttribute("aria-label", "Code language");
      select.addEventListener("change", () => {
        const pos = typeof getPos === "function" ? getPos() : undefined;
        if (typeof pos !== "number" || !editor.isEditable) return;
        editor.view.dispatch(
          editor.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, language: select.value || null })
        );
      });

      const copy = document.createElement("button");
      copy.type = "button";
      copy.className = "lw-code__copy";
      copy.textContent = "Copy";
      copy.addEventListener("click", () => {
        void navigator.clipboard?.writeText(current.textContent).then(
          () => {
            copy.textContent = "Copied";
            setTimeout(() => (copy.textContent = "Copy"), 1200);
          },
          () => undefined
        );
      });
      bar.append(select, copy);

      const body = document.createElement("div");
      body.className = "lw-code__body";
      const gutter = document.createElement("div");
      gutter.className = "lw-code__gutter";
      gutter.contentEditable = "false";
      gutter.setAttribute("aria-hidden", "true");
      const pre = document.createElement("pre");
      const code = document.createElement("code");
      pre.append(code);
      body.append(gutter, pre);
      dom.append(bar, body);

      const render = (n: PMNode) => {
        const lang = String(n.attrs.language ?? "");
        fillSelect(select, lang);
        code.className = lang ? `language-${lang}` : "";
        fillGutter(gutter, lineCount(n.textContent));
      };
      render(node);

      return {
        dom,
        contentDOM: code,
        update: (updated) => {
          if (updated.type !== current.type) return false;
          current = updated;
          render(updated);
          return true;
        },
        // The toolbar handles its own events; ProseMirror must not treat them as edits.
        stopEvent: (event) => bar.contains(event.target as Node),
        ignoreMutation: (mutation) =>
          bar.contains(mutation.target) || gutter.contains(mutation.target),
      };
    };
  },
});
