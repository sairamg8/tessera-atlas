import type { JSONContent } from "@tiptap/react";
import { isTextColor } from "./textColors.ts";
import { detailsToMarkdown } from "./markdownDetailsBlocks.ts";
import { getAttachmentKind } from "./assetResolver.ts";
import { escapeAttr } from "./markdownHtmlHelpers.ts";
import { databaseToMarkdown } from "./databaseMarkdown.ts";
import type { DbModel } from "./databaseModel.ts";

/**
 * Serializes TipTap ProseMirror JSON back into clean, portable Markdown.
 */
export function editorJsonToMarkdown(doc: JSONContent): string {
  if (!doc.content) return "";
  const blocks = doc.content.map((node) => serializeBlock(node, 0));
  while (blocks.length > 0 && blocks[blocks.length - 1] === "") {
    blocks.pop();
  }
  while (blocks.length > 0 && blocks[0] === "") {
    blocks.shift();
  }
  return blocks
    .map((block, idx) => (block === "" && idx > 0 && idx < blocks.length - 1 ? "<br>" : block))
    .filter((s) => s !== null)
    .join("\n\n")
    .trim();
}

function wrapEmphasis(text: string, prefix: string, suffix: string): string {
  const lead = text.match(/^\s*/)?.[0] ?? "";
  const trail = text.match(/\s*$/)?.[0] ?? "";
  const core = text.slice(lead.length, text.length - trail.length);
  if (!core) return text;
  return `${lead}${prefix}${core}${suffix}${trail}`;
}

function serializeInline(nodes?: JSONContent[], inTableCell = false): string {
  if (!nodes) return "";
  return nodes
    .map((n) => {
      if (n.type === "hardBreak") return inTableCell ? "<br>" : "  \n";
      let text = n.text ?? "";
      if (!n.marks || n.marks.length === 0) return text;
      const ordered = [...n.marks].sort((a, b) => {
        if (a.type === "code") return -1;
        if (b.type === "code") return 1;
        return 0;
      });
      for (const m of ordered) {
        if (m.type === "code") {
          const longestRun = Math.max(0, ...(text.match(/`+/g) ?? []).map((s) => s.length));
          const fence = "`".repeat(longestRun + 1);
          const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
          text = `${fence}${pad}${text}${pad}${fence}`;
        } else if (m.type === "bold") text = wrapEmphasis(text, "**", "**");
        else if (m.type === "italic") text = wrapEmphasis(text, "*", "*");
        else if (m.type === "underline") text = `<u>${text}</u>`;
        else if (m.type === "strike") text = wrapEmphasis(text, "~~", "~~");
        else if (m.type === "highlight") {
          const color = m.attrs?.color ? String(m.attrs.color) : "";
          text = color
            ? `<mark data-color="${escapeAttr(color)}">${text}</mark>`
            : `==${text}==`;
        } else if (m.type === "textColor" && isTextColor(m.attrs?.color)) {
          text = `<span data-text-color="${m.attrs.color}">${text}</span>`;
        } else if (m.type === "link" && m.attrs?.href) text = `[${text}](${m.attrs.href})`;
      }
      return text;
    })
    .join("");
}

/**
 * A paragraph whose text starts with a block marker (`## `, `> `, `- `, `1. `,
 * `---`) would reload as a heading, quote, list or rule. Escape the marker on
 * every line so the text round-trips as typed. `#tag` (no space) is left alone.
 */
export function escapeParagraphStart(text: string): string {
  return text
    .split("\n")
    .map((line) =>
      line
        .replace(/^(\s*)(#{1,6})(?=\s|$)/, "$1\\$2")
        .replace(/^(\s*)>/, "$1\\>")
        .replace(/^(\s*)([-*+])(?=\s|$)/, "$1\\$2")
        .replace(/^(\s*)(\d{1,9})([.)])(?=\s|$)/, "$1$2\\$3")
        .replace(/^(\s*)(([-*_])\s*\3\s*\3[\s\-*_]*)$/, "$1\\$2"),
    )
    .join("\n");
}

function serializeBlock(node: JSONContent, depth: number, orderedDepth = 0): string {
  const indent = " ".repeat(depth * 2 + orderedDepth);

  switch (node.type) {
    case "heading": {
      const level = Math.min(6, Math.max(1, Number(node.attrs?.level ?? 1)));
      return `${"#".repeat(level)} ${serializeInline(node.content)}`;
    }
    case "paragraph":
      return `${indent}${escapeParagraphStart(serializeInline(node.content))}`;
    case "mediaAttachment": {
      const src = String(node.attrs?.src ?? "").trim();
      const alt = String(node.attrs?.alt ?? "").trim();
      const kind = String(node.attrs?.kind ?? getAttachmentKind(undefined, src));
      const width = Number(node.attrs?.width ?? 100);
      if (!src) return "";
      const dest = /\s/.test(src) ? `<${src}>` : src;
      if (kind === "image") {
        const baseAlt = alt || src.split("/").pop() || "image";
        const widthSuffix = width && width !== 100 ? `|${width}%` : "";
        return `![${baseAlt}${widthSuffix}](${dest})`;
      }
      return `[${alt || src.split("/").pop() || "file"}](${dest})`;
    }
    case "bulletList":
      return (node.content ?? [])
        .map((li) => {
          const first = li.content?.[0];
          const rest = li.content?.slice(1) ?? [];
          const headText = first
            ? first.type === "paragraph"
              ? serializeInline(first.content)
              : serializeBlock(first, 0, 0)
            : "";
          const head = `${indent}- ${headText}`;
          const tail = rest
            .map((r) => serializeBlock(r, depth + 1, orderedDepth))
            .filter(Boolean)
            .join("\n");
          return tail ? `${head}\n${tail}` : head;
        })
        .join("\n");
    case "orderedList":
      return (node.content ?? [])
        .map((li, idx) => {
          const first = li.content?.[0];
          const rest = li.content?.slice(1) ?? [];
          const headText = first
            ? first.type === "paragraph"
              ? serializeInline(first.content)
              : serializeBlock(first, 0, 0)
            : "";
          const head = `${indent}${idx + 1}. ${headText}`;
          const tail = rest
            .map((r) => serializeBlock(r, depth + 1, orderedDepth + 1))
            .filter(Boolean)
            .join("\n");
          return tail ? `${head}\n${tail}` : head;
        })
        .join("\n");
    case "taskList":
      return (node.content ?? [])
        .map((ti) => {
          const checked = ti.attrs?.checked ? "x" : " ";
          const first = ti.content?.[0];
          const rest = ti.content?.slice(1) ?? [];
          const headText = first
            ? first.type === "paragraph"
              ? serializeInline(first.content)
              : serializeBlock(first, 0, 0)
            : "";
          const head = `${indent}- [${checked}] ${headText}`;
          const tail = rest
            .map((r) => serializeBlock(r, depth + 1, orderedDepth))
            .filter(Boolean)
            .join("\n");
          return tail ? `${head}\n${tail}` : head;
        })
        .join("\n");
    case "blockquote":
      return (node.content ?? [])
        .map((child) => serializeBlock(child, 0, 0))
        .join("\n\n")
        .split("\n")
        .map((l) => (l ? `> ${l}` : ">"))
        .join("\n");
    case "callout": {
      const kind = String(node.attrs?.kind ?? "tip");
      const rawChildren = node.content ?? [];
      const firstNode = rawChildren[0];
      const firstIsBoldTitle =
        firstNode?.type === "paragraph" &&
        (firstNode.content?.length ?? 0) > 0 &&
        firstNode.content!.every((c) => c.marks?.some((m) => m.type === "bold"));
      const serialized = rawChildren.map((c) => serializeBlock(c, 0, 0)).filter(Boolean);
      const title = firstIsBoldTitle ? serialized[0].replace(/^\*\*(.+)\*\*$/, "$1") : "";
      const bodyBlocks = firstIsBoldTitle ? serialized.slice(1) : serialized;
      const bodyLines = bodyBlocks
        .join("\n\n")
        .split("\n")
        .map((l) => (l ? `> ${l}` : ">"))
        .join("\n");
      const header = title ? `> [!${kind}] ${title}` : `> [!${kind}]`;
      return bodyLines ? `${header}\n${bodyLines}` : header;
    }
    case "codeBlock": {
      const lang = String(node.attrs?.language ?? "");
      const code = (node.content ?? []).map((c) => c.text ?? "").join("");
      const maxRun = Math.max(2, ...(code.match(/`{3,}/g) ?? []).map((s) => s.length));
      const fence = "`".repeat(maxRun + 1);
      return `${indent}${fence}${lang}\n${code}\n${fence}`;
    }
    case "horizontalRule":
      return "---";
    case "details": {
      // Toggle block (item 3c): <details>/<summary> HTML around ordinary Markdown.
      const [summary, content] = node.content ?? [];
      const summaryText = (summary?.content ?? []).map((c) => c.text ?? "").join("");
      const body = (content?.content ?? [])
        .map((c) => serializeBlock(c, 0, 0))
        .filter(Boolean)
        .join("\n\n");
      const md = detailsToMarkdown(Boolean(node.attrs?.open), summaryText, body);
      return indent ? md.split("\n").map((l) => (l ? indent + l : l)).join("\n") : md;
    }
    case "databaseBlock": {
      try {
        const model = JSON.parse(String(node.attrs?.model ?? "")) as DbModel;
        return model && Array.isArray(model.columns) ? databaseToMarkdown(model) : "";
      } catch {
        return "";
      }
    }
    case "table": {
      const rows = node.content ?? [];
      if (rows.length === 0) return "";
      const mdRows = rows.map((row) => {
        const cells = (row.content ?? []).map((cell) =>
          (cell.content ?? [])
            .map((p) => serializeInline(p.content, true))
            .filter(Boolean)
            .join("<br>")
            .replace(/\|/g, "\\|")
        );
        return `| ${cells.join(" | ")} |`;
      });
      if (mdRows.length >= 1) {
        const colCount = rows[0].content?.length ?? 1;
        const sep = `| ${Array(colCount).fill("---").join(" | ")} |`;
        mdRows.splice(1, 0, sep);
      }
      return mdRows.join("\n");
    }
    default:
      return serializeInline(node.content);
  }
}
