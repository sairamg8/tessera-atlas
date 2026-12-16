import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createAtlasBus } from "@atlas/shared";
import { openAtlasUri, parseAtlasUri, type AtlasMode } from "../src/bridge/atlasUri.ts";
import {
  ATLAS_MODE_STORAGE_KEY,
  ATLAS_THEME_STORAGE_KEY,
  dispatchAtlasBack,
  loadInitialIsDark,
  loadInitialMode,
  normalizeNextMode,
  parseThemeSyncDetail
} from "../src/shellContract.ts";
import { resolveAtlasPaneActivity } from "../src/shellPanePolicy.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

function makeMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(key: string) {
      return map.get(key) ?? null;
    }
  };
}

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectSourceFiles(full));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

test("Phase 0/1: AtlasShell mode switching, persistence, and pane activity contracts", () => {
  assert.equal(loadInitialMode(makeMemoryStorage({ [ATLAS_MODE_STORAGE_KEY]: "action" })), "action");
  assert.equal(loadInitialMode(makeMemoryStorage({ [ATLAS_MODE_STORAGE_KEY]: "knowledge" })), "knowledge");
  assert.equal(loadInitialMode(makeMemoryStorage({ [ATLAS_MODE_STORAGE_KEY]: "split" })), "action");
  assert.equal(loadInitialMode(makeMemoryStorage({ [ATLAS_MODE_STORAGE_KEY]: "unknown" })), "action");
  assert.equal(loadInitialMode(makeMemoryStorage()), "action");
  assert.equal(
    loadInitialMode({
      getItem() {
        throw new Error("storage blocked");
      }
    }),
    "action"
  );

  assert.equal(normalizeNextMode("knowledge"), "knowledge");
  assert.equal(normalizeNextMode("action"), "action");
  assert.equal(normalizeNextMode("split"), "action");

  assert.deepEqual(resolveAtlasPaneActivity("action", "knowledge", false), {
    isActionActive: true,
    isKnowledgeActive: false
  });
  assert.deepEqual(resolveAtlasPaneActivity("knowledge", "action", false), {
    isActionActive: false,
    isKnowledgeActive: true
  });
  assert.deepEqual(resolveAtlasPaneActivity("split", "knowledge", false), {
    isActionActive: false,
    isKnowledgeActive: true
  });
  assert.deepEqual(resolveAtlasPaneActivity("action", "action", true), {
    isActionActive: false,
    isKnowledgeActive: false
  });

  const atlasShellSrc = fs.readFileSync(path.join(REPO_ROOT, "apps/web/src/AtlasShell.tsx"), "utf8");
  assert.ok(atlasShellSrc.includes('atlasBus.on("switch-mode"'));
  assert.ok(atlasShellSrc.includes('e.key === "1"') && atlasShellSrc.includes('switchMode("action")'));
  assert.ok(atlasShellSrc.includes('e.key === "2"') && atlasShellSrc.includes('switchMode("knowledge")'));
  assert.ok(atlasShellSrc.includes("localStorage.setItem(ATLAS_MODE_STORAGE_KEY, safeNext)"));
  assert.ok(atlasShellSrc.includes("activeEl.blur()"));
  assert.ok(atlasShellSrc.includes("el.inert = isInert"));
});

test("Phase 0/1: unified theme sync polarity and cross-module loop guards", () => {
  assert.equal(loadInitialIsDark(makeMemoryStorage({ [ATLAS_THEME_STORAGE_KEY]: "obsidian" })), true);
  assert.equal(loadInitialIsDark(makeMemoryStorage({ [ATLAS_THEME_STORAGE_KEY]: "warm" })), false);
  assert.equal(loadInitialIsDark(makeMemoryStorage({ [ATLAS_THEME_STORAGE_KEY]: "dark" })), false);
  assert.equal(loadInitialIsDark(makeMemoryStorage()), false);
  assert.equal(
    loadInitialIsDark({
      getItem() {
        throw new Error("storage blocked");
      }
    }),
    false
  );

  // OS dark-mode fallback when storage key is unset
  const prevWin = (globalThis as { window?: unknown }).window;
  try {
    (globalThis as { window?: unknown }).window = {
      matchMedia: (query: string) => ({ matches: query === "(prefers-color-scheme: dark)" }),
    };
    assert.equal(loadInitialIsDark(makeMemoryStorage()), true);
    assert.equal(loadInitialIsDark(makeMemoryStorage({ [ATLAS_THEME_STORAGE_KEY]: "warm" })), false);
  } finally {
    if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window?: unknown }).window = prevWin;
  }

  assert.equal(parseThemeSyncDetail({ source: "tessera", dark: true }), true);
  assert.equal(parseThemeSyncDetail({ source: "loreweft", dark: false }), false);
  assert.equal(parseThemeSyncDetail({ source: "tessera", dark: "true" }), null);
  assert.equal(parseThemeSyncDetail({ source: "tessera" }), null);
  assert.equal(parseThemeSyncDetail(null), null);
  assert.equal(parseThemeSyncDetail("obsidian"), null);

  const atlasShellSrc = fs.readFileSync(path.join(REPO_ROOT, "apps/web/src/AtlasShell.tsx"), "utf8");
  // The theme-sync logic spans the persistence hook (emits) and the external-signals hook (loop guard).
  const tesseraPersistSrc = ["useAppPersistence.ts", "useAppExternalSignals.ts"]
    .map((f) => fs.readFileSync(path.join(REPO_ROOT, "packages/tessera-app/src/hooks", f), "utf8"))
    .join("\n");
  const loreweftAppSrc = fs.readFileSync(
    path.join(REPO_ROOT, "packages/loreweft-app/src/App.tsx"),
    "utf8"
  );

  assert.ok(atlasShellSrc.includes('atlasBus.on("theme-sync"'));
  assert.ok(tesseraPersistSrc.includes("ATLAS_THEME_STORAGE_KEY"));
  assert.ok(tesseraPersistSrc.includes('atlasBus.emit("theme-sync"'));
  assert.ok(tesseraPersistSrc.includes('detail.source === "tessera"'));
  assert.ok(loreweftAppSrc.includes("ATLAS_THEME_STORAGE_KEY"));
  assert.ok(loreweftAppSrc.includes('atlasBus.emit("theme-sync"'));
  assert.ok(loreweftAppSrc.includes('detail.source === "loreweft"'));
});

test("Phase 0/1: tessera:// and loreweft:// deep link parsing and dispatch", () => {
  assert.deepEqual(parseAtlasUri("  tessera://item/TES-42  "), {
    app: "tessera",
    kind: "item",
    id: "TES-42"
  });
  assert.deepEqual(parseAtlasUri("tessera://whiteboard/wb%201%2F2"), {
    app: "tessera",
    kind: "whiteboard",
    id: "wb 1/2"
  });
  assert.deepEqual(parseAtlasUri("loreweft://note/folder%2Fmy%20note"), {
    app: "loreweft",
    kind: "note",
    id: "folder/my note"
  });
  assert.equal(parseAtlasUri("https://example.com/item/1"), null);
  assert.equal(parseAtlasUri("tessera://item/"), null);
  assert.equal(parseAtlasUri("loreweft://note"), null);

  const runOpen = (uri: string, currentMode: AtlasMode) => {
    const bus = createAtlasBus();
    const switched: AtlasMode[] = [];
    const delays: number[] = [];
    const scheduled: Array<() => void> = [];
    const dispatched: Array<{ type: string; detail: unknown }> = [];
    bus.on("focus-tessera-item", (detail) => {
      dispatched.push({ type: "focus-tessera-item", detail });
    });
    bus.on("focus-loreweft-note", (detail) => {
      dispatched.push({ type: "focus-loreweft-note", detail });
    });
    const ok = openAtlasUri(uri, (next) => switched.push(next), currentMode, {
      bus,
      schedule(fn, ms) {
        delays.push(ms);
        scheduled.push(fn);
      }
    });
    for (const fn of scheduled) fn();
    return { ok, switched, delays, dispatched };
  };

  assert.deepEqual(runOpen("tessera://item/TES-9", "knowledge"), {
    ok: true,
    switched: ["action"],
    delays: [20],
    dispatched: [{ type: "focus-tessera-item", detail: { itemIdOrKey: "TES-9" } }]
  });
  assert.deepEqual(runOpen("tessera://whiteboard/wb-1", "action"), {
    ok: true,
    switched: [],
    delays: [20],
    dispatched: [{ type: "focus-tessera-item", detail: { whiteboardId: "wb-1" } }]
  });
  assert.deepEqual(runOpen("loreweft://note/note%201", "action"), {
    ok: true,
    switched: ["knowledge"],
    delays: [20],
    dispatched: [{ type: "focus-loreweft-note", detail: { noteId: "note 1" } }]
  });
  assert.deepEqual(runOpen("loreweft://note/n-2", "split"), {
    ok: true,
    switched: [],
    delays: [20],
    dispatched: [{ type: "focus-loreweft-note", detail: { noteId: "n-2" } }]
  });
  assert.deepEqual(runOpen("invalid://foo/bar", "action"), {
    ok: false,
    switched: [],
    delays: [],
    dispatched: []
  });
});

test("Phase 0/1: Android back delegation priority order and split-pane fallback", () => {
  const makeHandlers = (tesseraResult: boolean, loreweftResult: boolean) => {
    const calls: string[] = [];
    return {
      calls,
      handlers: {
        closeSyncModal: () => calls.push("closeSyncModal"),
        closeGlobalSettings: () => calls.push("closeGlobalSettings"),
        closePalette: () => calls.push("closePalette"),
        handleTesseraBack: () => {
          calls.push("tesseraBack");
          return tesseraResult;
        },
        handleLoreweftBack: () => {
          calls.push("loreweftBack");
          return loreweftResult;
        }
      }
    };
  };

  {
    const { calls, handlers } = makeHandlers(true, true);
    assert.equal(
      dispatchAtlasBack(
        {
          syncModalOpen: true,
          globalSettingsOpen: true,
          paletteOpen: true,
          mode: "action",
          activeSplitPane: "action"
        },
        handlers
      ),
      true
    );
    assert.deepEqual(calls, ["closeSyncModal"]);
  }
  {
    const { calls, handlers } = makeHandlers(true, true);
    assert.equal(
      dispatchAtlasBack(
        {
          syncModalOpen: false,
          globalSettingsOpen: true,
          paletteOpen: true,
          mode: "knowledge",
          activeSplitPane: "knowledge"
        },
        handlers
      ),
      true
    );
    assert.deepEqual(calls, ["closeGlobalSettings"]);
  }
  {
    const { calls, handlers } = makeHandlers(true, true);
    assert.equal(
      dispatchAtlasBack(
        {
          syncModalOpen: false,
          globalSettingsOpen: false,
          paletteOpen: true,
          mode: "action",
          activeSplitPane: "action"
        },
        handlers
      ),
      true
    );
    assert.deepEqual(calls, ["closePalette"]);
  }

  {
    const { calls, handlers } = makeHandlers(false, true);
    assert.equal(
      dispatchAtlasBack(
        {
          syncModalOpen: false,
          globalSettingsOpen: false,
          paletteOpen: false,
          mode: "action",
          activeSplitPane: "knowledge"
        },
        handlers
      ),
      false
    );
    assert.deepEqual(calls, ["tesseraBack"]);
  }
  {
    const { calls, handlers } = makeHandlers(true, false);
    assert.equal(
      dispatchAtlasBack(
        {
          syncModalOpen: false,
          globalSettingsOpen: false,
          paletteOpen: false,
          mode: "knowledge",
          activeSplitPane: "action"
        },
        handlers
      ),
      false
    );
    assert.deepEqual(calls, ["loreweftBack"]);
  }

  {
    const { calls, handlers } = makeHandlers(true, false);
    assert.equal(
      dispatchAtlasBack(
        {
          syncModalOpen: false,
          globalSettingsOpen: false,
          paletteOpen: false,
          mode: "split",
          activeSplitPane: "knowledge"
        },
        handlers
      ),
      true
    );
    assert.deepEqual(calls, ["loreweftBack", "tesseraBack"]);
  }
  {
    const { calls, handlers } = makeHandlers(false, true);
    assert.equal(
      dispatchAtlasBack(
        {
          syncModalOpen: false,
          globalSettingsOpen: false,
          paletteOpen: false,
          mode: "split",
          activeSplitPane: "action"
        },
        handlers
      ),
      true
    );
    assert.deepEqual(calls, ["tesseraBack", "loreweftBack"]);
  }
  {
    const { calls, handlers } = makeHandlers(false, false);
    assert.equal(
      dispatchAtlasBack(
        {
          syncModalOpen: false,
          globalSettingsOpen: false,
          paletteOpen: false,
          mode: "split",
          activeSplitPane: "action"
        },
        handlers
      ),
      false
    );
    assert.deepEqual(calls, ["tesseraBack", "loreweftBack"]);
  }
});

test("Phase 1 regression guard: zero legacy __atlas globals or CustomEvent('atlas:*') remain", () => {
  const forbidden = [
    "__atlasTesseraState",
    "__atlasTesseraSyncStatus",
    "__atlasLoreweftSyncStatus",
    "__atlasSyncTessera",
    "__atlasSyncLoreweft",
    "__atlasResetTessera",
    "__atlasPreviewTesseraAttachment",
    "__tesseraHandleAndroidBack",
    "__loreweftHandleBack",
    'CustomEvent("atlas:'
  ];

  const srcDirs = [
    path.join(REPO_ROOT, "apps/web/src"),
    path.join(REPO_ROOT, "packages/tessera-app/src"),
    path.join(REPO_ROOT, "packages/loreweft-app/src")
  ];

  for (const dir of srcDirs) {
    for (const file of collectSourceFiles(dir)) {
      const content = fs.readFileSync(file, "utf8");
      for (const token of forbidden) {
        assert.equal(
          content.includes(token),
          false,
          `Legacy cross-app token "${token}" still present in ${path.relative(REPO_ROOT, file)}`
        );
      }
    }
  }
});

test("Sync CLI modal, 60s default auto-sync, and back priority contracts", () => {
  const calls: string[] = [];
  const handled = dispatchAtlasBack(
    {
      syncCliOpen: true,
      syncModalOpen: true,
      globalSettingsOpen: false,
      paletteOpen: false,
      mode: "action",
      activeSplitPane: "action"
    },
    {
      closeSyncCli: () => calls.push("syncCli"),
      closeSyncModal: () => calls.push("syncModal"),
      closeGlobalSettings: () => calls.push("settings"),
      closePalette: () => calls.push("palette")
    }
  );
  assert.equal(handled, true);
  assert.deepEqual(calls, ["syncCli"]);

  const atlasShellSrc = fs.readFileSync(path.join(REPO_ROOT, "apps/web/src/AtlasShell.tsx"), "utf8");
  assert.ok(atlasShellSrc.includes("<SyncCliModal"));
  assert.ok(atlasShellSrc.includes("setSyncCliOpen(true)"));
  assert.ok(atlasShellSrc.includes("atlasBus.isAutoSyncEnabled()"));

  const vaultStoreSrc = fs.readFileSync(
    path.join(REPO_ROOT, "packages/loreweft-app/src/store/useVaultStore.ts"),
    "utf8"
  );
  assert.ok(vaultStoreSrc.includes("autoSyncEnabled: true"));
  assert.ok(vaultStoreSrc.includes("version: 2"));

  const tesseraEffectsSrc = fs.readFileSync(
    path.join(REPO_ROOT, "packages/tessera-app/src/hooks/useDriveSyncEffects.ts"),
    "utf8"
  );
  assert.ok(tesseraEffectsSrc.includes("atlasBus.isAutoSyncEnabled()"));
});
