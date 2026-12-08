import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadPreferences, normalizePreferences, savePreferences } from "../src/services/clientStorage.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), "utf8");
}

function readCssWithImports(relPath: string, seen = new Set<string>()): string {
  const resolved = path.resolve(REPO_ROOT, relPath);
  if (seen.has(resolved)) return "";
  seen.add(resolved);
  const raw = fs.readFileSync(resolved, "utf8");
  return raw.replace(/^\s*@import\s+["'](\.[^"']+)["']\s*;\s*$/gm, (_m, relImport: string) => {
    const target = path.resolve(path.dirname(resolved), relImport);
    if (!fs.existsSync(target)) return _m;
    return readCssWithImports(path.relative(REPO_ROOT, target), seen);
  });
}

function withMockLocalStorage(fn: (store: Map<string, string>) => void) {
  const prev = (globalThis as { localStorage?: unknown }).localStorage;
  const map = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, String(v));
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
    clear: () => {
      map.clear();
    }
  };
  try {
    fn(map);
  } finally {
    if (prev === undefined) {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    } else {
      (globalThis as { localStorage?: unknown }).localStorage = prev;
    }
  }
}

test("Item 10: clientStorage clears selectedDateIso on restart and validates dates", () => {
  // Startup / default normalization drops persisted selectedDateIso so restarts never stay trapped on old dates
  const restarted = normalizePreferences({ selectedDateIso: "2026-11-15", timeFilter: "today" });
  assert.equal(restarted.selectedDateIso, null);

  // In-session normalization validates real calendar dates and rejects future dates
  assert.equal(
    normalizePreferences({ selectedDateIso: "2026-12-01" }, { preserveSelectedDate: true, todayIso: "2026-12-06" })
      .selectedDateIso,
    "2026-12-01"
  );
  assert.equal(
    normalizePreferences({ selectedDateIso: "2026-12-07" }, { preserveSelectedDate: true, todayIso: "2026-12-06" })
      .selectedDateIso,
    null
  );
  assert.equal(
    normalizePreferences({ selectedDateIso: "2026-02-31" }, { preserveSelectedDate: true, todayIso: "2026-12-06" })
      .selectedDateIso,
    null
  );
  assert.equal(
    normalizePreferences({ selectedDateIso: "bad-date" }, { preserveSelectedDate: true, todayIso: "2026-12-06" })
      .selectedDateIso,
    null
  );

  // savePreferences never persists selectedDateIso to storage
  withMockLocalStorage(() => {
    const base = normalizePreferences(null);
    savePreferences({ ...base, selectedDateIso: "2026-12-01", timeFilter: "today" });
    const reloaded = loadPreferences();
    assert.equal(reloaded.selectedDateIso, null);
    assert.equal(reloaded.timeFilter, "today");
  });
});

test("Item 10: Table/Board panels hide OverdueCarryoverBanner on date view, pass allItems, and clear selectedDateIso on Review", () => {
  for (const rel of [
    "packages/tessera-app/src/components/TablePanel.tsx",
    "packages/tessera-app/src/components/BoardPanel.tsx"
  ]) {
    const src = readSrc(rel);
    assert.ok(src.includes("showOverdueBanner={!activeDateIso && prefs.timeFilter === \"today\" && overdueItems.length > 0}"), `${rel} must hide OverdueCarryoverBanner when activeDateIso is set`);
    assert.ok(src.includes("selectedDateIso: null"), `${rel} Review/onShowAllTime must clear selectedDateIso`);
    assert.ok(src.includes("allItems={snapshot.items}"), `${rel} must pass allItems={snapshot.items} for liveItemIds`);
  }
});

test("Item 10: TableView resets pagination on selectedDateIso change and passes liveItemIds to FocusHeatmapCard", () => {
  const tableSrc = readSrc("packages/tessera-app/src/components/TableView.tsx");
  const boardSrc = readSrc("packages/tessera-app/src/components/BoardView.tsx");
  assert.match(tableSrc, /setPage\(1\);[\s\S]*?\[activeWorkspaceId,\s*timeFilter,\s*selectedDateIso,/);
  assert.ok(tableSrc.includes("liveItemIds={liveItemIds}"), "TableView must pass liveItemIds to FocusHeatmapCard");
  assert.ok(boardSrc.includes("liveItemIds={liveItemIds}"), "BoardView must pass liveItemIds to FocusHeatmapCard");
});

test("Item 10: useWorkspaceData supports constellation date filtering and uses qualifying sessions", () => {
  const src = readSrc("packages/tessera-app/src/hooks/useWorkspaceData.ts");
  assert.ok(src.includes('prefs.view === "constellation"'), "useWorkspaceData must filter constellation items by selectedDateIso");
  assert.ok(src.includes("getQualifyingSessionIsoDate(s) === activeDateIso"), "useWorkspaceData must match heatmap qualifying sessions");
});

test("Item 10: FocusDateViewBar uses reactive todayIso, blocks future navigation, and matches qualifying sessions", () => {
  const src = readSrc("packages/tessera-app/src/components/FocusDateViewBar.tsx");
  assert.ok(src.includes("useLocalDayKey()"), "FocusDateViewBar must use reactive useLocalDayKey()");
  assert.ok(src.includes("getQualifyingSessionIsoDate(s) === selectedDateIso"), "FocusDateViewBar must filter qualifying sessions");
  assert.ok(src.includes("disabled={!canGoNext}") && src.includes("selectedDateIso < todayIso"), "FocusDateViewBar must disable Next day at/past today");
});

test("Item 10: RiverView and FocusIntelligenceGrid scope telemetry, sessions, and empty state to selectedDateIso", () => {
  const riverSrc = readSrc("packages/tessera-app/src/components/RiverView.tsx");
  const intelSrc = readSrc("packages/tessera-app/src/components/FocusIntelligenceGrid.tsx");
  assert.ok(riverSrc.includes("const scopedSessions = useMemo("), "RiverView must compute date-scoped sessions");
  assert.ok(riverSrc.includes("<FocusIntelligenceGrid sessions={scopedSessions}"), "RiverView must pass scopedSessions to FocusIntelligenceGrid");
  assert.ok(riverSrc.includes("items.length === 0"), "RiverView must render an empty state when no items match");
  assert.ok(intelSrc.includes("selectedDateIso ? undefined : { days: 7 }"), "FocusIntelligenceGrid must drop 7-day rolling cutoff when scoped to a selected date");
});

test("Item 10: WorkspaceTabs avoids false Today checkmark and duplicated date label in mobile nowrap header", () => {
  const src = readSrc("packages/tessera-app/src/components/WorkspaceTabs.tsx");
  const respCss = readCssWithImports("packages/tessera-app/src/styles/app/responsive.css");
  const androidCss = readCssWithImports("packages/tessera-app/src/styles/app/android-ui.css");
  assert.ok(src.includes("const isActiveOption = !activeDateIso && timeFilter === opt.key;"), "WorkspaceTabs must not highlight Today when activeDateIso is set");
  assert.equal(src.includes("Date: {selectedDateIso}"), false, "WorkspaceTabs must not duplicate selectedDateIso in a second pill");
  assert.ok(src.includes("ws-date-clear-label") && respCss.includes(".ws-date-clear-label") && androidCss.includes(".ws-date-clear-label"), "Mobile/Android must compact the clear-date button label");
});
