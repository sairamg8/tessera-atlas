/**
 * Toggle (collapsible) blocks, AFFiNE parity item 3c.
 *
 * Markdown form, which GitHub and Obsidian both render as a real collapsible:
 *
 *   <details open>          ("open" only when the toggle was left open)
 *   <summary>Title</summary>
 *
 *   body: any Markdown, including another <details>
 *
 *   </details>
 *
 * The block is pulled out of the Markdown BEFORE the rest of the pipeline runs
 * (like database blocks), its body is converted by the caller's own
 * md -> html function (so nesting works), and a placeholder token is left in
 * its place. Lines inside fenced code are never treated as a toggle. A
 * `<details>` without a matching `</details>` or without a one-line
 * `<summary>` is left untouched (shown as text, as before this feature).
 */
import { escapeHtml } from "./markdownHtmlHelpers.ts";

export const DETAILS_TOKEN_PREFIX = "LOREWEFTDETAILSTOKEN";

const OPEN_RE = /^<details(\s+open)?\s*>$/i;
const CLOSE_RE = /^<\/details>$/i;
const SUMMARY_RE = /^<summary>(.*)<\/summary>$/i;
const FENCE_RE = /^\s{0,3}(`{3,}|~{3,})(.*)$/;

type Fence = { char: string; len: number } | null;

function stepFence(line: string, fence: Fence): { fence: Fence; isFenceLine: boolean } {
  const fm = line.match(FENCE_RE);
  if (!fm) return { fence, isFenceLine: false };
  const marker = fm[1];
  if (!fence) return { fence: { char: marker[0], len: marker.length }, isFenceLine: true };
  if (marker[0] === fence.char && marker.length >= fence.len && fm[2].trim() === "") {
    return { fence: null, isFenceLine: true };
  }
  return { fence, isFenceLine: false };
}

/** Summary text is stored HTML-escaped (`&lt;` etc.); turn it back into plain text. */
export function decodeSummary(raw: string): string {
  return raw
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

/** Plain summary text -> the escaped form written inside `<summary>`. */
export function encodeSummary(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, " ");
}

/** Index of the `</details>` closing the block opened at `start`, or -1. Fence- and nesting-aware. */
function findClose(lines: string[], start: number): number {
  let depth = 0;
  let fence: Fence = null;
  for (let i = start; i < lines.length; i++) {
    const step = stepFence(lines[i], fence);
    fence = step.fence;
    if (step.isFenceLine || fence) continue;
    const t = lines[i].trim();
    if (OPEN_RE.test(t)) depth++;
    else if (CLOSE_RE.test(t)) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Remove up to `n` leading spaces from each line (a toggle nested in a list item). */
function dedent(lines: string[], n: number): string[] {
  if (n === 0) return lines;
  const re = new RegExp(`^ {0,${n}}`);
  return lines.map((l) => l.replace(re, ""));
}

export function extractDetailsBlocks(
  markdown: string,
  renderBody: (md: string) => string
): { markdown: string; blocks: Map<string, string> } {
  const lines = markdown.split("\n");
  const out: string[] = [];
  const blocks = new Map<string, string>();
  let fence: Fence = null;
  let seq = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const step = stepFence(line, fence);
    fence = step.fence;
    if (step.isFenceLine || fence) {
      out.push(line);
      continue;
    }
    const open = line.trim().match(OPEN_RE);
    if (open) {
      let s = i + 1;
      while (s < lines.length && lines[s].trim() === "") s++;
      const summary = s < lines.length ? lines[s].trim().match(SUMMARY_RE) : null;
      const close = summary ? findClose(lines, i) : -1;
      if (summary && close > s) {
        const indent = line.length - line.trimStart().length;
        const body = dedent(lines.slice(s + 1, close), indent).join("\n").trim();
        const summaryText = decodeSummary(summary[1].trim());
        const html =
          `<details${open[1] ? " open" : ""}>` +
          `<summary>${escapeHtml(summaryText)}</summary>` +
          `<div data-type="detailsContent">${body ? renderBody(body) : "<p></p>"}</div>` +
          `</details>`;
        const token = `${DETAILS_TOKEN_PREFIX}${seq++}END`;
        blocks.set(token, html);
        out.push("", token, "");
        i = close;
        continue;
      }
    }
    out.push(line);
  }
  return { markdown: out.join("\n"), blocks };
}

export function restoreDetailsBlocks(html: string, blocks: Map<string, string>): string {
  let result = html;
  for (const [token, blockHtml] of blocks) {
    result = result.replace(new RegExp(`<p>\\s*${token}\\s*</p>|${token}`, "g"), () => blockHtml);
  }
  return result;
}

/** Serialize a details node's parts back to Markdown (the serializer supplies the body). */
export function detailsToMarkdown(open: boolean, summaryText: string, bodyMd: string): string {
  const head = `<details${open ? " open" : ""}>\n<summary>${encodeSummary(summaryText.trim())}</summary>`;
  return bodyMd.trim() ? `${head}\n\n${bodyMd.trim()}\n\n</details>` : `${head}\n\n</details>`;
}
