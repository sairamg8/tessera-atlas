import test from "node:test";
import assert from "node:assert/strict";
import { markdownToEditorHtml } from "../src/lib/markdownToEditorHtml.ts";
import { editorJsonToMarkdown, escapeParagraphStart } from "../src/lib/editorJsonToMarkdown.ts";
import { restoreDatabaseBlocks } from "../src/lib/markdownDatabaseBlocks.ts";

const para = (t: string) => ({ type: "paragraph", content: [{ type: "text", text: t }] });
const doc = (...content: object[]) => ({ type: "doc", content });

test("paragraph starting with ##### is escaped and reloads as a paragraph", () => {
  const md = editorJsonToMarkdown(doc(para("##### not a heading")));
  assert.match(md, /^\\#####/);
  const html = markdownToEditorHtml(md);
  assert.doesNotMatch(html, /<h5/);
  assert.match(html, /<p>##### not a heading<\/p>/);
});

test("paragraph starting with quote, bullet, number or rule marker stays a paragraph", () => {
  for (const text of ["> quoted", "- dash", "* star", "+ plus", "1. one", "12) twelve", "---", "* * *"]) {
    const md = editorJsonToMarkdown(doc(para(text)));
    const html = markdownToEditorHtml(md);
    assert.doesNotMatch(html, /<(blockquote|ul|ol|hr|h\d)/, `${text} -> ${html}`);
    assert.ok(html.includes(text.replace(">", "&gt;")), `${text} lost: ${html}`);
  }
});

test("hashtags and ordinary text are not escaped", () => {
  assert.equal(escapeParagraphStart("#tag at start"), "#tag at start");
  assert.equal(escapeParagraphStart("plain - text # here"), "plain - text # here");
  assert.equal(escapeParagraphStart("2026 was a year"), "2026 was a year");
  assert.equal(escapeParagraphStart("**bold** start"), "**bold** start");
});

test("every line after a hard break is escaped too", () => {
  assert.equal(escapeParagraphStart("first  \n# second"), "first  \n\\# second");
});

test("real headings still serialize as headings", () => {
  const md = editorJsonToMarkdown(
    doc({ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Real" }] }),
  );
  assert.equal(md.trim(), "## Real");
});

test("restoreDatabaseBlocks keeps $& and $1 in block HTML literally", () => {
  const blocks = new Map([["LWDBTOKEN0", '<div data-x="$& $1 $$">price $5</div>']]);
  const out = restoreDatabaseBlocks("<p>LWDBTOKEN0</p>", blocks);
  assert.equal(out, '<div data-x="$& $1 $$">price $5</div>');
});
