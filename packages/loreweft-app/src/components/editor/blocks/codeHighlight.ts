/**
 * Syntax highlighting for code blocks (AFFiNE parity item 3d).
 *
 * - Grammars (lowlight `common`, ~35 languages) are loaded with a dynamic
 *   import the first time a note contains a code block, so notes without code
 *   pay nothing at startup. Until then code shows as plain text.
 * - Highlighting is decorations only: the note text and the ``` fence language
 *   are never changed, so the Markdown on disk is exactly as before.
 * - A block with no language, or a language lowlight does not know, stays plain
 *   (no auto-detection: it guesses wrong on short snippets and costs a pass
 *   over every grammar per keystroke).
 * - Per-node cache: an unchanged code block keeps the same ProseMirror node
 *   object across edits elsewhere, so only the edited block is re-highlighted.
 */
import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { createLowlight } from "lowlight";

/** Larger blocks stay plain: highlighting a pasted 1 MB log would stall typing. */
export const MAX_HIGHLIGHT_CHARS = 100_000;

export const lowlight = createLowlight();
let grammars: Promise<void> | null = null;
let grammarsReady = false;

export function codeGrammarsReady(): boolean {
  return grammarsReady;
}

export function loadCodeGrammars(): Promise<void> {
  grammars ??= import("./codeGrammars.ts").then(({ common }) => {
    lowlight.register(common);
    grammarsReady = true;
  });
  return grammars;
}

type HastNode = {
  type: string;
  value?: string;
  properties?: { className?: unknown };
  children?: HastNode[];
};
export type TokenSpan = { from: number; to: number; className: string };

/** Flatten a lowlight tree into [from, to) spans (offsets in the code text) with their hljs classes. */
export function highlightSpans(language: string, code: string): TokenSpan[] {
  if (!language || code.length > MAX_HIGHLIGHT_CHARS || !lowlight.registered(language)) return [];
  const spans: TokenSpan[] = [];
  let offset = 0;
  const walk = (nodes: HastNode[], classes: string[]) => {
    for (const n of nodes) {
      if (n.type === "text") {
        const len = (n.value ?? "").length;
        if (classes.length && len) spans.push({ from: offset, to: offset + len, className: classes.join(" ") });
        offset += len;
      } else if (n.children) {
        const own = Array.isArray(n.properties?.className) ? (n.properties.className as string[]) : [];
        walk(n.children, own.length ? [...classes, ...own] : classes);
      }
    }
  };
  walk(lowlight.highlight(language, code).children as HastNode[], []);
  return spans;
}

const spanCache = new WeakMap<PMNode, TokenSpan[]>();

function blockSpans(node: PMNode): TokenSpan[] {
  const hit = spanCache.get(node);
  if (hit) return hit;
  const spans = highlightSpans(String(node.attrs.language ?? ""), node.textContent);
  if (grammarsReady) spanCache.set(node, spans);
  return spans;
}

function buildDecorations(doc: PMNode): DecorationSet {
  if (!grammarsReady) return DecorationSet.empty;
  const decos: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "codeBlock") return true;
    for (const s of blockSpans(node)) {
      decos.push(Decoration.inline(pos + 1 + s.from, pos + 1 + s.to, { class: s.className }));
    }
    return false;
  });
  return DecorationSet.create(doc, decos);
}

const highlightKey = new PluginKey<DecorationSet>("lwCodeHighlight");

function docHasCode(doc: PMNode): boolean {
  let found = false;
  doc.descendants((node) => {
    if (found) return false;
    if (node.type.name === "codeBlock") found = true;
    return !found;
  });
  return found;
}

/**
 * Start loading grammars once the doc has a code block; redraw when they
 * arrive. Runs from the plugin view, so it also sees content set without an
 * update event (opening a note uses setContent with emitUpdate off).
 */
function ensureGrammarsFor(view: EditorView): void {
  if (grammarsReady || !docHasCode(view.state.doc)) return;
  void loadCodeGrammars().then(() => {
    if (view.isDestroyed) return;
    // Meta-only transaction: redraws decorations without touching the note.
    view.dispatch(view.state.tr.setMeta(highlightKey, "refresh").setMeta("addToHistory", false));
  });
}

export const CodeHighlight = Extension.create({
  name: "lwCodeHighlight",

  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: highlightKey,
        state: {
          init: (_, state) => buildDecorations(state.doc),
          apply: (tr, old) =>
            tr.docChanged || tr.getMeta(highlightKey) === "refresh" ? buildDecorations(tr.doc) : old,
        },
        props: {
          decorations: (state) => highlightKey.getState(state),
        },
        view: (view) => {
          ensureGrammarsFor(view);
          return { update: (v) => ensureGrammarsFor(v) };
        },
      }),
    ];
  },
});
