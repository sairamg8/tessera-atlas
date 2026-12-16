import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  MOBILE_CANVAS_BREAKPOINT,
  computeFitTransform,
  isCanvasEdgeInteractive,
  isCanvasReadOnlyViewport,
  shouldAutoFitMobileCanvas,
} from "../src/components/canvas/canvasGeometry.ts";
import type { CanvasNode } from "../src/types/vault.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_DIR = path.resolve(__dirname, "../src");

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(SRC_DIR, relPath), "utf8");
}

function readCssWithImports(relPath: string, seen = new Set<string>()): string {
  const resolved = path.resolve(SRC_DIR, relPath);
  if (seen.has(resolved)) return "";
  seen.add(resolved);
  const raw = fs.readFileSync(resolved, "utf8");
  return raw.replace(/^\s*@import\s+["'](\.[^"']+)["']\s*;\s*$/gm, (_m, relImport: string) => {
    const target = path.resolve(path.dirname(resolved), relImport);
    if (!fs.existsSync(target)) return _m;
    return readCssWithImports(path.relative(SRC_DIR, target), seen);
  });
}

function makeNode(overrides: Partial<CanvasNode> = {}): CanvasNode {
  return {
    id: "node_1",
    type: "sticky",
    x: 200,
    y: 120,
    w: 260,
    h: 140,
    text: "Card",
    ...overrides,
  };
}

test("isCanvasReadOnlyViewport aligns mobile breakpoint at 768px so tablets (769-900px) stay editable", () => {
  assert.equal(MOBILE_CANVAS_BREAKPOINT, 768);
  assert.equal(isCanvasReadOnlyViewport({ isAndroidNative: false, windowWidth: 768 }), true);
  assert.equal(isCanvasReadOnlyViewport({ isAndroidNative: false, windowWidth: 390 }), true);
  assert.equal(isCanvasReadOnlyViewport({ isAndroidNative: false, windowWidth: 769 }), false);
  assert.equal(isCanvasReadOnlyViewport({ isAndroidNative: false, windowWidth: 900 }), false);
  assert.equal(
    isCanvasReadOnlyViewport({ isAndroidNative: false, windowWidth: 1280, containerWidth: 700 }),
    true
  );
  assert.equal(
    isCanvasReadOnlyViewport({ isAndroidNative: false, windowWidth: 1280, containerWidth: 820 }),
    false
  );
  assert.equal(isCanvasReadOnlyViewport({ isAndroidNative: true, windowWidth: 1280 }), true);
});

test("computeFitTransform centers nodes cleanly and rejects empty or zero-sized viewports", () => {
  const nodes = [
    makeNode({ id: "a", x: 100, y: 100, w: 200, h: 100 }),
    makeNode({ id: "b", x: 500, y: 300, w: 200, h: 100 }),
  ];

  assert.equal(computeFitTransform([], 400, 600, 36), null);
  assert.equal(computeFitTransform(nodes, 0, 600, 36), null);
  assert.equal(computeFitTransform(nodes, 400, 0, 36), null);

  const fit = computeFitTransform(nodes, 400, 600, 36);
  assert.ok(fit);
  assert.ok(fit.zoom >= 0.25 && fit.zoom <= 1.6);
  // Bounds center is (400, 250); at 400x600 viewport center is (200, 300)
  assert.equal(fit.pan.x, Math.round(200 - 400 * fit.zoom));
  assert.equal(fit.pan.y, Math.round(300 - 250 * fit.zoom));
});

test("shouldAutoFitMobileCanvas waits for async Drive sync nodes and never overrides user pan/zoom", () => {
  // Initial empty mount before Drive sync finishes
  assert.equal(
    shouldAutoFitMobileCanvas({
      isMobileViewer: true,
      nodeCount: 0,
      activeBoardId: "board_main",
      lastFittedBoardId: null,
      userInteracted: false,
    }),
    false
  );

  // Nodes arrive asynchronously from Drive sync -> auto-fit runs once
  assert.equal(
    shouldAutoFitMobileCanvas({
      isMobileViewer: true,
      nodeCount: 3,
      activeBoardId: "board_main",
      lastFittedBoardId: null,
      userInteracted: false,
    }),
    true
  );

  // Already fitted for this board -> do not re-fit repeatedly
  assert.equal(
    shouldAutoFitMobileCanvas({
      isMobileViewer: true,
      nodeCount: 3,
      activeBoardId: "board_main",
      lastFittedBoardId: "board_main",
      userInteracted: false,
    }),
    false
  );

  // User already panned/zoomed manually -> never override camera
  assert.equal(
    shouldAutoFitMobileCanvas({
      isMobileViewer: true,
      nodeCount: 3,
      activeBoardId: "board_main",
      lastFittedBoardId: null,
      userInteracted: true,
    }),
    false
  );

  // Switching to another board resets interaction and fits the new board
  assert.equal(
    shouldAutoFitMobileCanvas({
      isMobileViewer: true,
      nodeCount: 2,
      activeBoardId: "board_2",
      lastFittedBoardId: "board_main",
      userInteracted: false,
    }),
    true
  );
});

test("isCanvasEdgeInteractive disables connector hit interception on mobile read-only and pan modes", () => {
  assert.equal(
    isCanvasEdgeInteractive({ isMobileViewer: true, spacePanning: false, tool: "select" }),
    false
  );
  assert.equal(
    isCanvasEdgeInteractive({ isMobileViewer: false, spacePanning: true, tool: "select" }),
    false
  );
  assert.equal(
    isCanvasEdgeInteractive({ isMobileViewer: false, spacePanning: false, tool: "pan" }),
    false
  );
  assert.equal(
    isCanvasEdgeInteractive({ isMobileViewer: false, spacePanning: false, tool: "select" }),
    true
  );
});

test("themes.css enforces >=28px fine targets, >=44px mobile/coarse 3-dots targets in cascade order, and canvas touch-action", () => {
  const css = readCssWithImports("styles/themes.css");

  assert.match(css, /\.canvas-viewport\s*\{[^}]*touch-action:\s*none;/s);

  const baseIdx = css.indexOf(".lw-folder-actions button,\n.lw-note-actions button");
  const media900Idx = css.indexOf("@media (max-width: 900px) {\n  .lw-folder-row,\n  .lw-note-row");
  const coarseIdx = css.indexOf("@media (pointer: coarse)");

  assert.ok(baseIdx !== -1, "base action button sizing rule exists");
  assert.ok(media900Idx > baseIdx, "@media (max-width: 900px) row/action override follows base rule");
  assert.ok(coarseIdx > media900Idx, "@media (pointer: coarse) follows 900px rule");

  const coarseBlock = css.slice(coarseIdx, css.indexOf("\n@media", coarseIdx + 1));
  assert.match(coarseBlock, /\.lw-note-more[\s\S]*min-width:\s*44px;[\s\S]*min-height:\s*44px;/);
  assert.doesNotMatch(coarseBlock, /min-width:\s*36px/);
});

test("Sidebar rows disable draggable on touch/coarse, mark 3-dots with lw-note-more, and guard Canvas shortcuts on empty vaults", () => {
  const folderTree = readSrc("components/sidebar/SidebarFolderTree.tsx");
  const pinnedSection = readSrc("components/sidebar/SidebarPinnedSection.tsx");
  const sidebar = readSrc("components/sidebar/SidebarFavorites.tsx");
  const sidebarActions = readSrc("components/sidebar/useSidebarMobileActions.ts");
  const palette = readSrc("components/CommandPalette.tsx");

  assert.match(folderTree, /draggable=\{!touchDragDisabled\}/);
  assert.match(readSrc("components/sidebar/useTouchDragDisabled.ts"), /\(pointer: coarse\)/);
  assert.match(folderTree, /className="lw-note-more"/);
  assert.match(pinnedSection, /className="lw-note-more"/);
  assert.match(sidebar, /className="lw-note-more"/);

  assert.match(sidebarActions, /createCanvasBoard\("Main Canvas"\)/);
  assert.match(palette, /createCanvasBoard\("Main Canvas"\)/);
});

test("App.tsx does not lock tablets/shortcuts out of empty Canvas and protects interactive taps from drawer swipe", () => {
  const app = readSrc("App.tsx");

  assert.doesNotMatch(app, /!hasMobileCanvasBoards && activeMode === "canvas"\)\s*\{\s*setMode\("page"\)/);
  // User 2026-12-16: the Canvas tab always shows on mobile, even with no boards yet.
  assert.match(app, /MOBILE_TABS\.map\(\(t\) => \{/);
  assert.match(app, /lw-note-actions,\s*\.lw-folder-actions,\s*\.lw-note-more,\s*\.lw-folder-more/);
  assert.match(app, /Math\.abs\(dx\)\s*<\s*24\s*\|\|\s*Math\.abs\(dx\)\s*<=\s*Math\.abs\(dy\)\s*\*\s*1\.5/);
  assert.match(app, /pointercancel/);
});

test("InfiniteCanvas.tsx gates View Only mutation leaks, connector hint, and connector pan trapping", () => {
  const canvas = readSrc("components/InfiniteCanvas.tsx");

  assert.match(
    canvas,
    /\{!isMobileViewer && \(\s*<div style=\{\{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "center" \}\}>/
  );
  assert.match(
    canvas,
    /\{!isMobileViewer && \(connectFromId \|\| tool === "connector"\) && presentSlideIdx === null && \(/
  );
  assert.match(canvas, /pointerEvents:\s*edgeInteractive\s*\?\s*"stroke"\s*:\s*"none"/);
  assert.match(canvas, /if \(!isPaneActive \|\| isMobileViewer\) return;/);
  assert.match(canvas, /onDrop=\{\(e\) => \{\s*if \(isMobileViewer\) return;/);
});
