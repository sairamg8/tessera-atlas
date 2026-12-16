import test from "node:test";
import assert from "node:assert/strict";
import { markdownToEditorHtml } from "../src/lib/markdownToEditorHtml.ts";
import { editorJsonToMarkdown } from "../src/lib/editorJsonToMarkdown.ts";
import { extractHeadings } from "../src/lib/markdown.ts";
import { BASIC_SLASH_COMMANDS } from "../src/components/editor/slashCommandsBasic.ts";

const heading = (level: number, text: string) => ({
  type: "heading",
  attrs: { level },
  content: [{ type: "text", text }],
});

test("H4-H6 in a note load into the editor as real headings", () => {
  const html = markdownToEditorHtml("#### Four\n\n##### Five\n\n###### Six");
  assert.match(html, /<h4>Four<\/h4>/);
  assert.match(html, /<h5>Five<\/h5>/);
  assert.match(html, /<h6>Six<\/h6>/);
});

test("seven hashes are not a heading (CommonMark stops at six)", () => {
  assert.match(markdownToEditorHtml("####### seven"), /<p>####### seven<\/p>/);
});

test("H4-H6 save back to the same Markdown", () => {
  const md = editorJsonToMarkdown({
    type: "doc",
    content: [heading(4, "Four"), heading(5, "Five"), heading(6, "Six")],
  });
  assert.equal(md.trim(), "#### Four\n\n##### Five\n\n###### Six");
});

test("the Outline lists H4-H6 at their own depth", () => {
  const levels = extractHeadings("# A\n#### B\n##### C\n###### D").map((h) => h.level);
  assert.deepEqual(levels, [1, 4, 5, 6]);
});

test("the slash menu offers every heading level from 1 to 6, in order", () => {
  const ids = BASIC_SLASH_COMMANDS.map((c) => c.id).filter((id) => /^h[1-6]$/.test(id));
  assert.deepEqual(ids, ["h1", "h2", "h3", "h4", "h5", "h6"]);
  for (const level of [4, 5, 6]) {
    const cmd = BASIC_SLASH_COMMANDS.find((c) => c.id === `h${level}`);
    assert.ok(cmd?.keywords.includes("#".repeat(level)), `h${level} is found by typing ${"#".repeat(level)}`);
  }
});
