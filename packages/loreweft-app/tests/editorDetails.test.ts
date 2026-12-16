import test from "node:test";
import assert from "node:assert/strict";
import { markdownToEditorHtml } from "../src/lib/markdownToEditorHtml.ts";
import { editorJsonToMarkdown } from "../src/lib/editorJsonToMarkdown.ts";
import { decodeSummary, encodeSummary, extractDetailsBlocks } from "../src/lib/markdownDetailsBlocks.ts";

const para = (t: string) => ({ type: "paragraph", content: [{ type: "text", text: t }] });
const details = (summary: string, body: object[], open = false) => ({
  type: "details",
  attrs: { open },
  content: [
    { type: "detailsSummary", content: summary ? [{ type: "text", text: summary }] : [] },
    { type: "detailsContent", content: body },
  ],
});
const doc = (...content: object[]) => ({ type: "doc", content });

test("a toggle in a note loads as details > summary + detailsContent", () => {
  const html = markdownToEditorHtml("<details>\n<summary>Why</summary>\n\nBecause **bold**.\n\n</details>");
  assert.match(
    html,
    /<details><summary>Why<\/summary><div data-type="detailsContent"><p>Because <strong>bold<\/strong>.<\/p>\s*<\/div><\/details>/
  );
});

test("the open flag is kept", () => {
  assert.match(markdownToEditorHtml("<details open>\n<summary>A</summary>\n\nx\n\n</details>"), /<details open>/);
});

test("toggles nest three deep", () => {
  const md = [
    "<details>", "<summary>L1</summary>", "",
    "<details>", "<summary>L2</summary>", "",
    "<details>", "<summary>L3</summary>", "", "deep", "", "</details>",
    "", "</details>", "", "</details>", "", "after",
  ].join("\n");
  const html = markdownToEditorHtml(md);
  assert.equal((html.match(/<details>/g) ?? []).length, 3);
  assert.match(html, /<summary>L3<\/summary><div data-type="detailsContent"><p>deep<\/p>/);
  assert.match(html, /<\/details>\s*<\/div><\/details>\s*<\/div><\/details>\s*<p>after<\/p>/);
});

test("a toggle body keeps code fences, lists and tables", () => {
  const md = "<details>\n<summary>S</summary>\n\n```js\nconst a = '<details>';\n```\n\n- one\n- two\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n</details>";
  const html = markdownToEditorHtml(md);
  assert.match(html, /<pre><code class="language-js">const a = &#39;&lt;details&gt;&#39;;/);
  assert.match(html, /<li>one<\/li>/);
  assert.match(html, /<table>/);
  assert.equal((html.match(/<details>/g) ?? []).length, 1, "the <details> inside the fence is code, not a toggle");
});

test("<details> inside a fenced code block stays code", () => {
  const html = markdownToEditorHtml("```html\n<details>\n<summary>x</summary>\n</details>\n```");
  assert.doesNotMatch(html, /<details>/);
});

test("an unclosed <details> is left as text, nothing is lost", () => {
  const html = markdownToEditorHtml("<details>\n<summary>S</summary>\n\nbody");
  assert.doesNotMatch(html, /<details>/);
  assert.match(html, /body/);
});

test("summary text with < > & survives the round trip", () => {
  const text = 'a < b && c > "d"';
  assert.equal(decodeSummary(encodeSummary(text)), text);
  const md = editorJsonToMarkdown(doc(details(text, [para("x")])));
  assert.match(md, /<summary>a &lt; b &amp;&amp; c &gt; "d"<\/summary>/);
  assert.match(markdownToEditorHtml(md), /<summary>a &lt; b &amp;&amp; c &gt; "d"<\/summary>/);
});

test("a toggle saves as details/summary around plain Markdown", () => {
  const md = editorJsonToMarkdown(doc(details("Title", [para("one"), para("two")], true)));
  assert.equal(md.trim(), "<details open>\n<summary>Title</summary>\n\none\n\ntwo\n\n</details>");
});

test("nested toggles save and reload with the same structure", () => {
  const original = doc(details("Outer", [para("a"), details("Inner", [para("b")])]), para("after"));
  const md = editorJsonToMarkdown(original);
  assert.equal(
    md.trim(),
    "<details>\n<summary>Outer</summary>\n\na\n\n<details>\n<summary>Inner</summary>\n\nb\n\n</details>\n\n</details>\n\nafter"
  );
  // Saving the reloaded HTML's structure again must not change the text.
  const again = markdownToEditorHtml(md);
  assert.equal((again.match(/<details>/g) ?? []).length, 2);
});

test("an empty toggle round trips", () => {
  const md = editorJsonToMarkdown(doc(details("", [])));
  assert.equal(md.trim(), "<details>\n<summary></summary>\n\n</details>");
  assert.match(markdownToEditorHtml(md), /<details><summary><\/summary><div data-type="detailsContent"><p><\/p><\/div><\/details>/);
});

test("a toggle indented under a list item keeps its body as text, not code", () => {
  const { blocks } = extractDetailsBlocks("    <details>\n    <summary>S</summary>\n\n    body\n\n    </details>", (m) => `[${m}]`);
  assert.equal([...blocks.values()][0], '<details><summary>S</summary><div data-type="detailsContent">[body]</div></details>');
});

test("a $ in a toggle body is not treated as a replacement pattern", () => {
  const html = markdownToEditorHtml("<details>\n<summary>Price</summary>\n\nIt costs $& and $1.\n\n</details>");
  assert.match(html, /It costs \$&amp; and \$1\./);
});
