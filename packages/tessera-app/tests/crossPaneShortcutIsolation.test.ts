import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  hasOpenForeignTesseraOverlay,
  isTesseraPaneContextAllowed,
  resolveTesseraShortcutAction,
  type ClosestQueryable
} from "../src/hooks/appShortcutPolicy.ts";
import {
  MODAL_OVERLAY_SELECTOR,
  hasOpenForeignLoreweftOverlay,
  hasOpenLoreweftOrAtlasOverlay,
  isForeignOrHiddenPaneTarget,
  isLoreweftFindShortcut,
  resolveLoreweftAppShortcutAction
} from "../../loreweft-app/src/lib/paneShortcutGuards.ts";
import { LoreweftPaneActiveContext } from "../../loreweft-app/src/lib/paneActiveContext.ts";
import { resolveAtlasPaneActivity } from "../../../apps/web/src/shellPanePolicy.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

function makeEl(opts: { tagName?: string; isContentEditable?: boolean; matchesSelectors?: string[] } = {}): ClosestQueryable {
  const matched = new Set(opts.matchesSelectors ?? []);
  return {
    tagName: opts.tagName ?? "DIV",
    isContentEditable: Boolean(opts.isContentEditable),
    closest(selector: string) {
      const parts = selector.split(",").map((s) => s.trim());
      for (const p of parts) {
        if (matched.has(p)) return {};
      }
      return null;
    }
  };
}

test("Item 6 (Tessera): inactive pane or hidden/foreign DOM suppresses all Action shortcuts", () => {
  const baseCtx = {
    isActive: false,
    otherModalOpen: false,
    anyModalOpen: false,
    hasZenTarget: true,
    activeElement: makeEl(),
    appRootElement: makeEl()
  };

  assert.equal(resolveTesseraShortcutAction({ key: "k", ctrlKey: true }, baseCtx), "none");
  assert.equal(resolveTesseraShortcutAction({ key: "k", metaKey: true }, baseCtx), "none");
  assert.equal(resolveTesseraShortcutAction({ key: "s", ctrlKey: true }, baseCtx), "none");
  assert.equal(resolveTesseraShortcutAction({ key: "h" }, baseCtx), "none");
  assert.equal(resolveTesseraShortcutAction({ key: "Escape" }, baseCtx), "none");

  // Defense-in-depth when isActive=true but DOM is inside hidden pane or focus is in Loreweft/Atlas palette
  const hiddenRoot = makeEl({ matchesSelectors: [".atlas-pane.is-hidden"] });
  assert.equal(isTesseraPaneContextAllowed(true, makeEl(), hiddenRoot), false);

  const foreignFocus = makeEl({ matchesSelectors: [".atlas-scope-loreweft"] });
  assert.equal(
    resolveTesseraShortcutAction({ key: "k", ctrlKey: true }, { ...baseCtx, isActive: true, activeElement: foreignFocus }),
    "none"
  );

  const atlasPaletteFocus = makeEl({ matchesSelectors: [".atlas-palette-backdrop"] });
  assert.equal(
    resolveTesseraShortcutAction({ key: "h" }, { ...baseCtx, isActive: true, activeElement: atlasPaletteFocus }),
    "none"
  );
});

test("Item 6 (Tessera): Ctrl/Cmd+Shift+K does not trigger Tessera Command Palette while Ctrl/Cmd+K does", () => {
  const activeCtx = {
    isActive: true,
    otherModalOpen: false,
    anyModalOpen: false,
    hasZenTarget: true,
    activeElement: makeEl(),
    appRootElement: makeEl()
  };

  assert.equal(resolveTesseraShortcutAction({ key: "k", ctrlKey: true, shiftKey: true }, activeCtx), "none");
  assert.equal(resolveTesseraShortcutAction({ key: "k", metaKey: true, shiftKey: true }, activeCtx), "none");
  assert.equal(resolveTesseraShortcutAction({ key: "k", ctrlKey: true, altKey: true }, activeCtx), "none");
  assert.equal(resolveTesseraShortcutAction({ key: "k", ctrlKey: true }, activeCtx), "toggle_command_palette");
  assert.equal(resolveTesseraShortcutAction({ key: "s", ctrlKey: true, shiftKey: true }, activeCtx), "none");
  assert.equal(resolveTesseraShortcutAction({ key: "s", ctrlKey: true }, activeCtx), "save_zen");
  assert.equal(resolveTesseraShortcutAction({ key: "h" }, activeCtx), "toggle_controls");
  assert.equal(resolveTesseraShortcutAction({ key: "Escape" }, activeCtx), "escape");
});

test("Item 6 (Loreweft): paneActiveContext defaults to true and shortcut guards isolate inactive/foreign/shift events", () => {
  assert.equal((LoreweftPaneActiveContext as unknown as { _currentValue: boolean })._currentValue, true);

  // Inactive Knowledge pane blocks Ctrl+K, Cmd+O, Ctrl+D, Escape, and Ctrl+F
  assert.equal(resolveLoreweftAppShortcutAction(false, { key: "k", ctrlKey: true }, "page"), "none");
  assert.equal(resolveLoreweftAppShortcutAction(false, { key: "o", metaKey: true }, "page"), "none");
  assert.equal(resolveLoreweftAppShortcutAction(false, { key: "d", ctrlKey: true }, "page"), "none");
  assert.equal(resolveLoreweftAppShortcutAction(false, { key: "Escape" }, "page"), "none");
  assert.equal(isLoreweftFindShortcut(false, { key: "f", ctrlKey: true }, null, null), false);

  // Active Knowledge pane ignores Ctrl/Cmd+Shift+K and Ctrl/Cmd+Shift+F (reserved for Atlas unified search / non-find)
  assert.equal(resolveLoreweftAppShortcutAction(true, { key: "k", ctrlKey: true, shiftKey: true }, "page"), "none");
  assert.equal(resolveLoreweftAppShortcutAction(true, { key: "o", metaKey: true, shiftKey: true }, "page"), "none");
  assert.equal(isLoreweftFindShortcut(true, { key: "f", ctrlKey: true, shiftKey: true }, null, null), false);

  // Active Knowledge pane triggers expected non-shift shortcuts
  assert.equal(resolveLoreweftAppShortcutAction(true, { key: "k", ctrlKey: true }, "page"), "toggle_palette");
  assert.equal(resolveLoreweftAppShortcutAction(true, { key: "o", metaKey: true }, "page"), "toggle_palette");
  assert.equal(resolveLoreweftAppShortcutAction(true, { key: "d", ctrlKey: true }, "page"), "open_daily_note");
  assert.equal(resolveLoreweftAppShortcutAction(true, { key: "d", ctrlKey: true }, "canvas"), "none");
  assert.equal(isLoreweftFindShortcut(true, { key: "f", ctrlKey: true }, makeEl(), makeEl(), makeEl()), true);

  // Foreign scope (Tessera / Excalidraw), hidden pane, or open modal overlay blocks Canvas/Editor events
  const tesseraTarget = makeEl({ matchesSelectors: [".atlas-scope-tessera"] });
  const hiddenLorePane = makeEl({ matchesSelectors: ["[aria-hidden='true']"] });
  assert.equal(isForeignOrHiddenPaneTarget(tesseraTarget, null, makeEl(), false), true);
  assert.equal(isForeignOrHiddenPaneTarget(makeEl(), tesseraTarget, makeEl(), false), true);
  assert.equal(isForeignOrHiddenPaneTarget(makeEl(), makeEl(), hiddenLorePane, false), true);
  assert.equal(isForeignOrHiddenPaneTarget(makeEl(), makeEl(), makeEl(), true), true);
  assert.equal(isForeignOrHiddenPaneTarget(makeEl(), makeEl(), makeEl(), false), false);

  // PageEditor Ctrl/Cmd+F blocked when hasModalOverlay = true
  assert.equal(
    isLoreweftFindShortcut(true, { key: "f", ctrlKey: true }, makeEl(), makeEl(), makeEl(), true),
    false
  );
  assert.equal(
    isLoreweftFindShortcut(true, { key: "f", metaKey: true }, makeEl(), makeEl(), makeEl(), true),
    false
  );
});

test("Item 6 (Iteration 2): overlay selectors, DOM overlay guards, and foreign modal blocking", () => {
  for (const required of [
    ".atlas-palette-backdrop",
    ".atlas-modal-host .lw-modal-backdrop",
    ".atlas-modal-host .cmd-backdrop",
    ".cmd-backdrop",
    ".lw-modal-backdrop",
    ".modal-backdrop"
  ]) {
    assert.ok(MODAL_OVERLAY_SELECTOR.includes(required), `MODAL_OVERLAY_SELECTOR missing ${required}`);
  }

  // Explicit foreignOverlayOpen blocks all Tessera and Loreweft shortcuts
  assert.equal(
    resolveTesseraShortcutAction(
      { key: "k", ctrlKey: true },
      {
        isActive: true,
        otherModalOpen: false,
        anyModalOpen: false,
        hasZenTarget: true,
        activeElement: makeEl(),
        appRootElement: makeEl(),
        foreignOverlayOpen: true
      }
    ),
    "none"
  );
  assert.equal(
    resolveTesseraShortcutAction(
      { key: "Escape" },
      {
        isActive: true,
        otherModalOpen: false,
        anyModalOpen: false,
        hasZenTarget: true,
        activeElement: makeEl(),
        appRootElement: makeEl(),
        foreignOverlayOpen: true
      }
    ),
    "none"
  );
  assert.equal(
    resolveLoreweftAppShortcutAction(true, { key: "k", ctrlKey: true }, "page", makeEl(), makeEl(), true),
    "none"
  );
  assert.equal(
    resolveLoreweftAppShortcutAction(true, { key: "Escape" }, "page", makeEl(), makeEl(), true),
    "none"
  );

  // Mock document.querySelectorAll to verify DOM overlay checks and hidden knowledge host ignoring
  const origDoc = (globalThis as { document?: unknown }).document;
  const makeMatch = (hiddenAncestorSelectors: string[]) => ({
    closest(selector: string) {
      const parts = selector.split(",").map((s) => s.trim());
      for (const p of parts) {
        if (hiddenAncestorSelectors.includes(p)) return {};
      }
      return null;
    }
  });

  try {
    let entries = new Map<string, Array<ReturnType<typeof makeMatch>>>();
    (globalThis as { document?: unknown }).document = {
      querySelectorAll(selector: string) {
        const out: Array<ReturnType<typeof makeMatch>> = [];
        for (const [key, nodes] of entries.entries()) {
          if (selector.includes(key)) out.push(...nodes);
        }
        return out;
      }
    };

    // Visible .cmd-backdrop blocks PageEditor Ctrl/Cmd+F (even with default 5-arg call) and Canvas overlays
    entries = new Map([[".cmd-backdrop", [makeMatch([])]]]);
    assert.equal(hasOpenLoreweftOrAtlasOverlay(), true);
    assert.equal(isLoreweftFindShortcut(true, { key: "f", ctrlKey: true }, makeEl(), makeEl(), makeEl()), false);

    // Visible .modal-backdrop (Tessera) blocks Loreweft overlays & app shortcuts
    entries = new Map([[".modal-backdrop", [makeMatch([])]]]);
    assert.equal(hasOpenLoreweftOrAtlasOverlay(), true);
    assert.equal(hasOpenForeignLoreweftOverlay(), true);
    assert.equal(resolveLoreweftAppShortcutAction(true, { key: "k", ctrlKey: true }, "page"), "none");

    // Visible .atlas-modal-host .lw-modal-backdrop blocks Tessera shortcuts
    entries = new Map([[".atlas-modal-host .lw-modal-backdrop", [makeMatch([])]]]);
    assert.equal(hasOpenForeignTesseraOverlay(), true);
    assert.equal(isTesseraPaneContextAllowed(true, makeEl(), makeEl()), false);

    // Hidden .atlas-knowledge-modal-host.is-hidden / [inert] modal does NOT block Action mode!
    entries = new Map([
      [".atlas-modal-host .lw-modal-backdrop", [makeMatch([".atlas-knowledge-modal-host.is-hidden", "[inert]"])]],
      [".atlas-modal-host .cmd-backdrop", [makeMatch([".atlas-knowledge-modal-host.is-hidden", "[inert]"])]],
      [".cmd-backdrop", [makeMatch([".atlas-knowledge-modal-host.is-hidden", "[inert]"])]]
    ]);
    assert.equal(hasOpenForeignTesseraOverlay(), false);
    assert.equal(hasOpenLoreweftOrAtlasOverlay(), false);
    assert.equal(isTesseraPaneContextAllowed(true, makeEl(), makeEl()), true);
  } finally {
    if (origDoc === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = origDoc;
    }
  }
});

test("Item 6 (Iteration 2): AtlasShell split-mode last-focused-pane isolation, React 18 inert, and Escape/portal wiring", () => {
  assert.deepEqual(resolveAtlasPaneActivity("action", "knowledge", false), {
    isActionActive: true,
    isKnowledgeActive: false
  });
  assert.deepEqual(resolveAtlasPaneActivity("knowledge", "action", false), {
    isActionActive: false,
    isKnowledgeActive: true
  });
  assert.deepEqual(resolveAtlasPaneActivity("split", "action", false), {
    isActionActive: true,
    isKnowledgeActive: false
  });
  assert.deepEqual(resolveAtlasPaneActivity("split", "knowledge", false), {
    isActionActive: false,
    isKnowledgeActive: true
  });
  assert.deepEqual(resolveAtlasPaneActivity("split", "action", true), {
    isActionActive: false,
    isKnowledgeActive: false
  });

  const atlasShellSrc = fs.readFileSync(path.join(REPO_ROOT, "apps/web/src/AtlasShell.tsx"), "utf8");
  assert.equal(/<section[\s\S]*?\binert=/.test(atlasShellSrc), false, "AtlasShell must not pass JSX inert prop in React 18");
  assert.ok(atlasShellSrc.includes(".inert = isInert"), "AtlasShell must sync DOM .inert via useEffect");
  assert.ok(atlasShellSrc.includes("atlas-knowledge-modal-host"), "AtlasShell must isolate Knowledge portals in .atlas-knowledge-modal-host");

  const portalHostSrc = fs.readFileSync(path.join(REPO_ROOT, "packages/loreweft-app/src/lib/portalHost.ts"), "utf8");
  assert.ok(portalHostSrc.includes(".atlas-knowledge-modal-host"));

  const cmdPaletteSrc = fs.readFileSync(path.join(REPO_ROOT, "packages/loreweft-app/src/components/CommandPalette.tsx"), "utf8");
  assert.ok(cmdPaletteSrc.includes('className="cmd-backdrop"'));
  assert.ok(cmdPaletteSrc.includes("useLoreweftPaneActive"));
  assert.ok(cmdPaletteSrc.includes('window.addEventListener("keydown"'));

  const atlasCmdPaletteSrc = fs.readFileSync(path.join(REPO_ROOT, "apps/web/src/bridge/AtlasCommandPalette.tsx"), "utf8");
  assert.ok(atlasCmdPaletteSrc.includes('window.addEventListener("keydown"'));

  const pageEditorSrc = fs.readFileSync(path.join(REPO_ROOT, "packages/loreweft-app/src/components/PageEditor.tsx"), "utf8");
  assert.ok(pageEditorSrc.includes("hasOpenLoreweftOrAtlasOverlay()"));
});
