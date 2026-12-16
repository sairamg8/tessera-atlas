import { marked } from "marked";
import { getAttachmentKind } from "./assetResolver.ts";
import {
  ATTACHMENT_EXT_RE,
  EMPTY_TASK_SENTINEL,
  convertGfmTaskListsDom,
  escapeAttr,
  escapeHtml,
  preprocessEmptyTaskItems,
  preprocessHighlights,
} from "./markdownHtmlHelpers.ts";
import { extractDatabaseBlocks, restoreDatabaseBlocks } from "./markdownDatabaseBlocks.ts";
import { extractDetailsBlocks, restoreDetailsBlocks } from "./markdownDetailsBlocks.ts";

// Inline HTML a note may carry. Text colour spans only with a palette name
// (TextColorMark.TEXT_COLORS); anything else is escaped and shown as text.
const SAFE_INLINE_HTML_RE =
  /^(?:<mark(?:\s+data-color="[^"]*")?>|<\/mark>|<u>|<\/u>|<br\s*\/?>|<span data-text-color="(?:gray|red|orange|yellow|green|blue|purple|pink)">|<\/span>)$/i;

function isSafeLinkHref(href: string | null | undefined): boolean {
  if (!href) return false;
  const trimmed = href.trim();
  if (!trimmed) return false;
  // Strip ASCII control chars & whitespace before scheme check (prevents "java\tscript:")
  const normalized = trimmed.replace(/[\u0000-\u0020]+/g, "").toLowerCase();
  if (normalized.startsWith("#") || normalized.startsWith("/")) return true;
  if (
    normalized.startsWith("http://") ||
    normalized.startsWith("https://") ||
    normalized.startsWith("mailto:") ||
    normalized.startsWith("tel:") ||
    // B-21: cross-app deep links produced by the Atlas bridge
    normalized.startsWith("loreweft://") ||
    normalized.startsWith("tessera://")
  ) {
    return true;
  }
  // Relative path without a scheme
  return !/^[a-z][a-z0-9+.-]*:/i.test(normalized);
}

/**
 * Converts stored Markdown into TipTap-compatible HTML (preserving task lists,
 * callouts, highlights, underline, code blocks, tables, [[wikilinks]],
 * CommonMark images `![alt](path)`, Obsidian media embeds `![[file.ext]]`,
 * and standalone attachment links `[label](Assets/file.pdf)`).
 */
export function markdownToEditorHtml(markdown: string): string {
  // Toggles first: their bodies are converted by a recursive call, so nested
  // toggles, database blocks and fences inside them go through this same path.
  const detailsExtract = extractDetailsBlocks(markdown.replace(/\r\n/g, "\n"), markdownToEditorHtml);
  const dbExtract = extractDatabaseBlocks(detailsExtract.markdown);
  const normalized = preprocessEmptyTaskItems(preprocessHighlights(dbExtract.markdown));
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
  safeRenderer.link = ({ href, title, tokens }) => {
    const label = safeRenderer.parser.parseInline(tokens);
    if (!isSafeLinkHref(href)) return label;
    const titleAttr = title ? ` title="${escapeAttr(title)}"` : "";
    return `<a href="${escapeAttr(href)}"${titleAttr}>${label}</a>`;
  };
  safeRenderer.image = ({ href, text }) => {
    if (!isSafeLinkHref(href)) return escapeHtml(text || "");
    return `<img src="${escapeAttr(href)}" alt="${escapeAttr(text || "")}">`;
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
        let innerHtml = marked.parse(preprocessEmptyTaskItems(sections.join("\n\n")), {
          async: false,
          gfm: true,
          renderer: safeRenderer,
        }) as string;
        innerHtml = innerHtml.replace(new RegExp(` ?${EMPTY_TASK_SENTINEL}`, "g"), "");
        processed.push(stashBlock(`<div data-callout="${escapeAttr(kind)}">${innerHtml}</div>`));
        continue;
      }

      const trimmed = line.trim();

      // 1b. Preserved interior blank paragraph (<br> on its own line)
      if (/^<br\s*\/?>$/i.test(trimmed)) {
        processed.push(stashBlock("<p></p>"));
        i++;
        continue;
      }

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
    breaks: true,
    renderer: safeRenderer,
  }) as string;

  // marked ends every code block with "\n" before </code>; the editor keeps it
  // as text and the serializer adds its own, so each save grew a blank line.
  html = html.replace(/\n<\/code><\/pre>/g, "</code></pre>");

  for (const [token, blockHtml] of injectedBlocks.entries()) {
    // Function replacer: a string would expand `$&` / `$1` inside the block HTML.
    html = html.replace(new RegExp(`<p>\\s*${token}\\s*</p>|${token}`, "g"), () => blockHtml);
  }

  html = html.replace(new RegExp(` ?${EMPTY_TASK_SENTINEL}`, "g"), "");
  html = restoreDatabaseBlocks(html, dbExtract.blocks);
  html = restoreDetailsBlocks(html, detailsExtract.blocks);

  return convertGfmTaskListsDom(html);
}
