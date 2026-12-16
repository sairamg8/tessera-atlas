import test from "node:test";
import assert from "node:assert/strict";
import {
  codeGrammarsReady,
  highlightSpans,
  loadCodeGrammars,
  MAX_HIGHLIGHT_CHARS,
} from "../src/components/editor/blocks/codeHighlight.ts";
import { CODE_LANGUAGES, languageOptions } from "../src/components/editor/blocks/codeLanguages.ts";
import { lineCount } from "../src/components/editor/blocks/CodeBlockView.ts";
import { markdownToEditorHtml } from "../src/lib/markdownToEditorHtml.ts";
import { editorJsonToMarkdown } from "../src/lib/editorJsonToMarkdown.ts";

const codeDoc = (language: string | null, text: string) => ({
  type: "doc",
  content: [{ type: "codeBlock", attrs: { language }, content: text ? [{ type: "text", text }] : [] }],
});

test("before grammars load, code stays plain (no spans, no error)", () => {
  assert.equal(codeGrammarsReady(), false);
  assert.deepEqual(highlightSpans("javascript", "const a = 1;"), []);
});

test("after loading, JavaScript gets keyword, number and string spans at the right offsets", async () => {
  await loadCodeGrammars();
  assert.equal(codeGrammarsReady(), true);
  const code = 'const a = 1; // hi\nlet s = "x";';
  const spans = highlightSpans("javascript", code);
  const text = (cls: string) => spans.filter((s) => s.className.includes(cls)).map((s) => code.slice(s.from, s.to));
  assert.deepEqual(text("hljs-keyword"), ["const", "let"]);
  assert.deepEqual(text("hljs-number"), ["1"]);
  assert.deepEqual(text("hljs-string"), ['"x"']);
  assert.deepEqual(text("hljs-comment"), ["// hi"]);
  for (const s of spans) assert.ok(s.from < s.to && s.to <= code.length);
});

test("fence aliases used in real notes highlight too (ts, py, sh, html, yml)", async () => {
  await loadCodeGrammars();
  for (const [lang, code] of [["ts", "const x: number = 1"], ["py", "def f(): pass"], ["sh", "echo hi"], ["html", "<b>x</b>"], ["yml", "a: 1"]]) {
    assert.ok(highlightSpans(lang, code).length > 0, `${lang} highlighted`);
  }
});

test("no language, an unknown language, or a huge block stays plain", async () => {
  await loadCodeGrammars();
  assert.deepEqual(highlightSpans("", "const a = 1"), []);
  assert.deepEqual(highlightSpans("mermaid", "graph TD; A-->B"), []);
  assert.deepEqual(highlightSpans("javascript", "x".repeat(MAX_HIGHLIGHT_CHARS + 1)), []);
});

test("every picker language is a grammar lowlight knows", async () => {
  await loadCodeGrammars();
  for (const { value } of CODE_LANGUAGES) {
    if (value) assert.ok(highlightSpans(value, "a").length >= 0, value);
  }
  const { lowlight } = await import("../src/components/editor/blocks/codeHighlight.ts");
  for (const { value } of CODE_LANGUAGES) if (value) assert.ok(lowlight.registered(value), value);
});

test("the picker keeps a stored language that is not in its list", () => {
  assert.equal(languageOptions("rust"), CODE_LANGUAGES);
  const extra = languageOptions("mermaid");
  assert.equal(extra.at(-1)?.value, "mermaid");
  assert.equal(extra.length, CODE_LANGUAGES.length + 1);
});

test("line numbers count lines, including an empty last line", () => {
  assert.equal(lineCount(""), 1);
  assert.equal(lineCount("a"), 1);
  assert.equal(lineCount("a\nb\n"), 3);
});

test("a fenced block with a language saves unchanged", () => {
  assert.equal(editorJsonToMarkdown(codeDoc("rust", "fn main() {}")).trim(), "```rust\nfn main() {}\n```");
  assert.match(markdownToEditorHtml("```rust\nfn main() {}\n```"), /<code class="language-rust">fn main\(\) \{\}/);
});

test("an unknown fence language is kept verbatim", () => {
  assert.equal(editorJsonToMarkdown(codeDoc("mermaid", "graph TD")).trim(), "```mermaid\ngraph TD\n```");
});

test("code containing ``` gets a longer fence so it survives", () => {
  const md = editorJsonToMarkdown(codeDoc("md", "```js\nx\n```")).trim();
  assert.ok(md.startsWith("````md\n") && md.endsWith("\n````"));
});

test("a four-backtick fence in a note loads as one code block", () => {
  const html = markdownToEditorHtml("````md\n```js\nx\n```\n````");
  assert.equal((html.match(/<pre>/g) ?? []).length, 1);
});

test("loading a code block adds no trailing newline, so saves do not grow blank lines", () => {
  const html = markdownToEditorHtml("```js\nconst a = 1;\n```\n\nafter");
  assert.match(html, /<code class="language-js">const a = 1;<\/code><\/pre>/);
  // Blank lines the user typed at the end of the code are kept.
  assert.match(markdownToEditorHtml("```\nx\n\n```"), /<code>x\n<\/code><\/pre>/);
});
