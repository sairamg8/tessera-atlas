/**
 * Pulls database blocks (schema line + table) out of raw Markdown before the
 * rest of the Markdown pipeline runs, so highlight / task preprocessing can
 * never touch the schema JSON or cell text. Fenced code is left alone.
 */
import { escapeAttr } from "./markdownHtmlHelpers.ts";
import { collectTableLines, databaseFromMarkdown, DB_MARKER_RE } from "./databaseMarkdown.ts";

export const DB_TOKEN_PREFIX = "LOREWEFTDBTOKEN";

export function databaseBlockHtml(modelJson: string): string {
  return `<div data-loreweft-db="${escapeAttr(modelJson)}"></div>`;
}

export function extractDatabaseBlocks(markdown: string): { markdown: string; blocks: Map<string, string> } {
  const lines = markdown.split("\n");
  const out: string[] = [];
  const blocks = new Map<string, string>();
  let fence: { char: string; len: number } | null = null;
  let seq = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fm = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
    if (fm) {
      const marker = fm[1];
      if (!fence) fence = { char: marker[0], len: marker.length };
      else if (marker[0] === fence.char && marker.length >= fence.len && fm[2].trim() === "") fence = null;
      out.push(line);
      continue;
    }
    if (!fence && DB_MARKER_RE.test(line.trim())) {
      const table = collectTableLines(lines, i + 1);
      const model = databaseFromMarkdown(line, table);
      if (model) {
        const token = `${DB_TOKEN_PREFIX}${seq++}END`;
        blocks.set(token, databaseBlockHtml(JSON.stringify(model)));
        out.push("", token, "");
        i += table.length;
        continue;
      }
    }
    out.push(line);
  }
  return { markdown: out.join("\n"), blocks };
}

export function restoreDatabaseBlocks(html: string, blocks: Map<string, string>): string {
  let result = html;
  for (const [token, blockHtml] of blocks) {
    // Function replacer: a string would expand `$&` / `$1` inside the block HTML.
    result = result.replace(new RegExp(`<p>\\s*${token}\\s*</p>|${token}`, "g"), () => blockHtml);
  }
  return result;
}
