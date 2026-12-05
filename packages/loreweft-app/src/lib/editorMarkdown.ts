import type { JSONContent } from "@tiptap/react";
import { marked } from "marked";
import { getAttachmentKind } from "./assetResolver";

const ATTACHMENT_EXT_RE =
  /\.(png|jpe?g|gif|webp|svg|avif|bmp|pdf|mp3|wav|ogg|m4a|flac|mp4|webm|mov|zip|docx?|xlsx?|pptx?|csv|json|txt)$/i;

function escapeAttr(val: string): string {
  return val
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeHtml(val: string): string {
  return val
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Replaces `==highlight==` outside fenced/inline code with `<mark>` before Markdown parsing.
 */
function preprocessHighlights(md: string): string {
  const lines = md.split("\n");
  let fence: { char: string; len: number } | null = null;
  return lines
    .map((line) => {
      const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
      if (fenceMatch) {
        const marker = fenceMatch[1];
        const info = fenceMatch[2];
        if (!fence) {
          if (marker[0] === "~" || !info.includes("`")) {
            fence = { char: marker[0], len: marker.length };
          }
          return line;
        } else if (marker[0] === fence.char && marker.length >= fence.len && info.trim() === "") {
          fence = null;
          return line;
        }
      }
      if (fence) return line;
      // Split outside inline code spans (`...` or ``...``)
      const parts = line.split(/(`+[^`\n]*`+)/g);
      return parts
        .map((seg, idx) => {
          if (idx % 2 === 1) return seg;
          return seg.replace(/==(?=\S)([^=\n]*?\S|\S)==/g, "<mark>$1</mark>");
        })
        .join("");
    })
    .join("\n");
}

function convertGfmTaskListsDom(html: string): string {
  if (typeof DOMParser === "undefined") return html;
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
  const root = doc.body.firstElementChild;
  if (!root) return html;

  const uls = Array.from(root.querySelectorAll("ul"));
  for (const ul of uls) {
    const items = Array.from(ul.children).filter((el) => el.tagName === "LI");
    const isTaskLi = (li: Element): HTMLInputElement | null => {
      const first = li.firstElementChild;
      if (first && first.tagName === "INPUT" && (first as HTMLInputElement).type === "checkbox") {
        return first as HTMLInputElement;
      }
      if (first && first.tagName === "P") {
        const pFirst = first.firstElementChild;
        if (pFirst && pFirst.tagName === "INPUT" && (pFirst as HTMLInputElement).type === "checkbox") {
          return pFirst as HTMLInputElement;
        }
      }
      return null;
    };

    const flags = items.map((li) => Boolean(isTaskLi(li)));
    if (!flags.some(Boolean)) continue;

    // If all items are task items, convert ul in place; if mixed, split cleanly
    const parent = ul.parentElement;
    if (!parent) continue;

    const buildTaskLi = (li: Element, cb: HTMLInputElement) => {
      const checked = cb.hasAttribute("checked");
      cb.remove();
      li.setAttribute("data-type", "taskItem");
      li.setAttribute("data-checked", checked ? "true" : "false");
      // Ensure non-empty leading inline content is wrapped in <p> for TipTap TaskItem schema
      const hasLeadingP = li.firstElementChild?.tagName === "P";
      if (!hasLeadingP) {
        const p = doc.createElement("p");
        while (li.firstChild && !["UL", "OL", "P", "DIV", "BLOCKQUOTE", "PRE"].includes((li.firstChild as Element).tagName ?? "")) {
          p.appendChild(li.firstChild);
        }
        li.insertBefore(p, li.firstChild);
      }
    };

    if (flags.every(Boolean)) {
      ul.setAttribute("data-type", "taskList");
      items.forEach((li) => {
        const cb = isTaskLi(li);
        if (cb) buildTaskLi(li, cb);
      });
    } else {
      const frag = doc.createDocumentFragment();
      let currentList: HTMLUListElement | null = null;
      let currentIsTask: boolean | null = null;
      for (const li of items) {
        const cb = isTaskLi(li);
        const liIsTask = Boolean(cb);
        if (!currentList || currentIsTask !== liIsTask) {
          currentList = doc.createElement("ul");
          if (liIsTask) currentList.setAttribute("data-type", "taskList");
          frag.appendChild(currentList);
          currentIsTask = liIsTask;
        }
        if (cb) buildTaskLi(li, cb);
        currentList.appendChild(li);
      }
      parent.replaceChild(frag, ul);
    }
  }

  return root.innerHTML;
}

const SAFE_INLINE_HTML_RE =
  /^(?:<mark(?:\s+data-color="[^"]*")?>|<\/mark>|<u>|<\/u>|<br\s*\/?>)$/i;

/**
 * Converts stored Markdown into TipTap-compatible HTML (preserving task lists,
 * callouts, highlights, underline, code blocks, tables, [[wikilinks]],
 * CommonMark images `![alt](path)`, Obsidian media embeds `![[file.ext]]`,
 * and standalone attachment links `[label](Assets/file.pdf)`).
 */
export function markdownToEditorHtml(markdown: string): string {
  const normalized = preprocessHighlights(markdown.replace(/\r\n/g, "\n"));
  const lines = normalized.split("\n");
  const processed: string[] = [];
  const injectedBlocks = new Map<string, string>();
  let blockSeq = 0;
  const stashBlock = (htmlBlock: string): string => {
    const token = `LOREWEFTBLOCKTOKEN${blockSeq++}END`;
    injectedBlocks.set(token, htmlBlock);
    return `\n${token}\n`;
  };

  let i = 0;
  let fence: { char: string; len: number } | null = null;

  const safeRenderer = new marked.Renderer();
  safeRenderer.html = ({ text }) => {
    const t = text.trim();
    if (SAFE_INLINE_HTML_RE.test(t)) return text;
    return escapeHtml(text);
  };

  while (i < lines.length) {
    const line = lines[i];
    const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      const info = fenceMatch[2];
      if (!fence) {
        if (marker[0] === "~" || !info.includes("`")) {
          fence = { char: marker[0], len: marker.length };
        }
        processed.push(line);
        i++;
        continue;
      } else if (marker[0] === fence.char && marker.length >= fence.len && info.trim() === "") {
        fence = null;
        processed.push(line);
        i++;
        continue;
      }
    }

    if (!fence) {
      // 1. Callout blocks (> [!kind] Title)
      const calloutMatch = line.match(/^>\s*\[!(\w+)\]\s*(.*)$/);
      if (calloutMatch) {
        const kind = calloutMatch[1].toLowerCase();
        const title = calloutMatch[2].trim();
        const bodyLines: string[] = [];
        i++;
        while (i < lines.length && lines[i].startsWith(">")) {
          bodyLines.push(lines[i].replace(/^>\s?/, ""));
          i++;
        }
        const sections: string[] = [];
        if (title) sections.push(`**${title}**`);
        if (bodyLines.length > 0) sections.push(bodyLines.join("\n"));
        const innerHtml = marked.parse(sections.join("\n\n"), {
          async: false,
          gfm: true,
          renderer: safeRenderer,
        }) as string;
        processed.push(stashBlock(`<div data-callout="${escapeAttr(kind)}">${innerHtml}</div>`));
        continue;
      }

      const trimmed = line.trim();

      // 2. Obsidian media embeds: ![[diagram.png]] or ![[Assets/spec.pdf|Spec]] or ![[img.png|50%]]
      const obsidianEmbed = trimmed.match(/^!\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/);
      if (obsidianEmbed && ATTACHMENT_EXT_RE.test(obsidianEmbed[1].trim())) {
        const rawTarget = obsidianEmbed[1].trim();
        const src = rawTarget.includes("/") ? rawTarget : `Assets/${rawTarget}`;
        const pipeVal = obsidianEmbed[2]?.trim() ?? "";
        const widthMatch = pipeVal.match(/^(\d{2,3})%$/);
        const width = widthMatch ? Math.min(100, Math.max(25, Number(widthMatch[1]))) : 100;
        const alt = widthMatch
          ? rawTarget.split("/").pop() ?? rawTarget
          : pipeVal || rawTarget.split("/").pop() || rawTarget;
        const kind = getAttachmentKind(undefined, src);
        processed.push(
          stashBlock(
            `<div data-media-attachment="true" data-src="${escapeAttr(src)}" data-alt="${escapeAttr(alt)}" data-kind="${kind}" data-width="${width}"></div>`
          )
        );
        i++;
        continue;
      }

      // 3. Standalone Markdown image: ![alt](src) or ![alt|50%](<path with spaces>)
      const imageLine = trimmed.match(/^!\[((?:\\.|[^\]])*)\]\((?:<([^>\n]+)>|([^)\n]+))\)$/);
      if (imageLine) {
        const rawAlt = imageLine[1].trim();
        const src = (imageLine[2] ?? imageLine[3]).trim();
        const widthSuffix = rawAlt.match(/^(.*)\|(\d{2,3})%$/);
        const alt = widthSuffix ? widthSuffix[1].trim() : rawAlt;
        const width = widthSuffix ? Math.min(100, Math.max(25, Number(widthSuffix[2]))) : 100;
        const kind = getAttachmentKind(undefined, src);
        processed.push(
          stashBlock(
            `<div data-media-attachment="true" data-src="${escapeAttr(src)}" data-alt="${escapeAttr(alt)}" data-kind="${kind}" data-width="${width}"></div>`
          )
        );
        i++;
        continue;
      }

      // 4. Standalone local attachment link: [Spec.pdf](Assets/spec-a1b2c3d4.pdf)
      const fileLink = trimmed.match(/^\[((?:\\.|[^\]])*)\]\((?:<([^>\n]+)>|([^)\n]+))\)$/);
      if (fileLink) {
        const alt = fileLink[1].trim();
        const src = (fileLink[2] ?? fileLink[3]).trim();
        if (!/^https?:\/\//i.test(src) && ATTACHMENT_EXT_RE.test(src)) {
          const kind = getAttachmentKind(undefined, src);
          processed.push(
            stashBlock(
              `<div data-media-attachment="true" data-src="${escapeAttr(src)}" data-alt="${escapeAttr(alt)}" data-kind="${kind}"></div>`
            )
          );
          i++;
          continue;
        }
      }
    }

    processed.push(line);
    i++;
  }

  let html = marked.parse(processed.join("\n"), {
    async: false,
    gfm: true,
    breaks: false,
    renderer: safeRenderer,
  }) as string;

  for (const [token, blockHtml] of injectedBlocks.entries()) {
    html = html.replace(new RegExp(`<p>\\s*${token}\\s*</p>|${token}`, "g"), blockHtml);
  }

  return convertGfmTaskListsDom(html);
}

/**
 * Serializes TipTap ProseMirror JSON back into clean, portable Markdown.
 */
export function editorJsonToMarkdown(doc: JSONContent): string {
  if (!doc.content) return "";
  return doc.content
    .map((node) => serializeBlock(node, 0))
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
        } else if (m.type === "link" && m.attrs?.href) text = `[${text}](${m.attrs.href})`;
      }
      return text;
    })
    .join("");
}

function serializeBlock(node: JSONContent, depth: number, orderedDepth = 0): string {
  const indent = " ".repeat(depth * 2 + orderedDepth);

  switch (node.type) {
    case "heading": {
      const level = Math.min(6, Math.max(1, Number(node.attrs?.level ?? 1)));
      return `${"#".repeat(level)} ${serializeInline(node.content)}`;
    }
    case "paragraph":
      return `${indent}${serializeInline(node.content)}`;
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
