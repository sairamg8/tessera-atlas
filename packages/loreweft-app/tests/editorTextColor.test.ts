import test from "node:test";
import assert from "node:assert/strict";
import { markdownToEditorHtml } from "../src/lib/markdownToEditorHtml.ts";
import { editorJsonToMarkdown } from "../src/lib/editorJsonToMarkdown.ts";
import { TEXT_COLORS, isTextColor } from "../src/lib/textColors.ts";

const para = (...content: object[]) => ({ type: "doc", content: [{ type: "paragraph", content }] });
const text = (t: string, marks: object[] = []) => ({ type: "text", text: t, marks });

test("a coloured span in a note loads into the editor as a coloured span", () => {
  const html = markdownToEditorHtml('Plain <span data-text-color="red">warning</span> end');
  assert.match(html, /<span data-text-color="red">warning<\/span>/);
});

test("every palette colour passes the md -> editor allow-list", () => {
  for (const c of TEXT_COLORS) {
    assert.match(markdownToEditorHtml(`<span data-text-color="${c}">x</span>`), new RegExp(`data-text-color="${c}"`));
  }
});

test("a colour name outside the palette is shown as text, never as markup", () => {
  const html = markdownToEditorHtml('<span data-text-color="#ff0000">x</span>');
  assert.doesNotMatch(html, /<span data-text-color/);
  assert.match(html, /&lt;span/);
});

test("a span carrying a style attribute is shown as text, never as markup", () => {
  const html = markdownToEditorHtml('<span data-text-color="red" style="position:fixed">x</span>');
  assert.doesNotMatch(html, /<span /);
});

test("coloured text saves as a span with the palette name", () => {
  const md = editorJsonToMarkdown(para(text("A "), text("blue", [{ type: "textColor", attrs: { color: "blue" } }])));
  assert.equal(md.trim(), 'A <span data-text-color="blue">blue</span>');
});

test("colour combines with bold and link and round trips", () => {
  const md = editorJsonToMarkdown(
    para(
      text("go", [
        { type: "bold" },
        { type: "textColor", attrs: { color: "green" } },
        { type: "link", attrs: { href: "https://example.com" } },
      ])
    )
  );
  assert.equal(md.trim(), '[<span data-text-color="green">**go**</span>](https://example.com)');
  const html = markdownToEditorHtml(md);
  assert.match(html, /<a href="https:\/\/example.com"><span data-text-color="green"><strong>go<\/strong><\/span><\/a>/);
});

test("a textColor mark with an unknown colour saves plain text", () => {
  const md = editorJsonToMarkdown(para(text("x", [{ type: "textColor", attrs: { color: "javascript:" } }])));
  assert.equal(md.trim(), "x");
});

test("isTextColor accepts only palette names", () => {
  assert.equal(isTextColor("red"), true);
  assert.equal(isTextColor("Red"), false);
  assert.equal(isTextColor(""), false);
  assert.equal(isTextColor(undefined), false);
});
