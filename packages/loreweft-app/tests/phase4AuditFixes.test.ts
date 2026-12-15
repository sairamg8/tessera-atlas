import test from "node:test";
import assert from "node:assert/strict";
import { markdownToEditorHtml } from "../src/lib/markdownToEditorHtml.ts";
import { flushAllPendingWrites, scheduleWorkspaceMetaSave } from "../src/store/vaultPersistence.ts";
import type { WorkspaceRecord } from "../src/types/vault.ts";

test("markdownToEditorHtml sanitizes XSS raw HTML and javascript:/data: link/image URLs", () => {
  const md = [
    "[click](javascript:alert(1))",
    "[tab](java\tscript:alert(2))",
    "[data](data:text/html,<script>alert(3)</script>)",
    "![img](javascript:alert(4))",
    "<script>alert(5)</script>",
    "<img src=x onerror=alert(6)>",
    "[safe](https://example.com)",
  ].join("\n\n");

  const html = markdownToEditorHtml(md);
  assert.equal(/javascript:/i.test(html), false, "must strip javascript: scheme");
  assert.equal(/data:text\/html/i.test(html), false, "must strip data:text/html scheme");
  assert.equal(/<script/i.test(html), false, "must escape <script> tags");
  assert.equal(/<img\b/i.test(html), false, "must escape raw <img> tags");
  assert.match(html, /&lt;img src=x onerror=alert\(6\)&gt;/);
  assert.match(html, /href="https:\/\/example\.com"/);
});

test("scheduleWorkspaceMetaSave emits loreweft:save-error when IDB write fails", async () => {
  const g = globalThis as unknown as {
    window?: Record<string, unknown>;
    indexedDB?: unknown;
  };
  const prevWindow = g.window;
  const prevIdb = g.indexedDB;
  const events: Array<{ type: string; detail: unknown }> = [];

  g.window = {
    dispatchEvent: (ev: { type: string; detail?: unknown }) => {
      events.push({ type: ev.type, detail: ev.detail });
      return true;
    },
  };
  g.indexedDB = undefined; // Forces idbPutWorkspaceRecord to reject

  try {
    const ws: WorkspaceRecord = {
      id: "ws_idb_fail",
      name: "IDB Fail",
      icon: "🧭",
      accentColor: "#d49b54",
      storageKind: "browser-local",
      path: null,
      attachmentsDir: "Assets",
      pinned: false,
      createdAt: 1000,
      lastOpenedAt: 2000,
    };
    scheduleWorkspaceMetaSave(ws, null);
    await flushAllPendingWrites();
    assert.equal(events.length, 1);
    assert.equal(events[0].type, "loreweft:save-error");
    assert.equal((events[0].detail as { kind?: string })?.kind, "workspace-meta");
  } finally {
    if (prevWindow === undefined) delete g.window;
    else g.window = prevWindow;
    if (prevIdb === undefined) delete g.indexedDB;
    else g.indexedDB = prevIdb;
  }
});
