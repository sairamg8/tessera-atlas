import type { TesseraSnapshot } from "./types.ts";
import { WORKFLOW_STATUSES } from "./types.ts";
import { getTimeBounds, toLocalIsoDate } from "./time.ts";
import { createDefaultExcalidrawScene } from "./seedScene.ts";
import { createSeedItems } from "./seedItems.ts";

const DAY_MS = 86_400_000;
const DEFAULT_SEED_EPOCH_MS = Date.UTC(2025, 0, 1, 8, 0, 0, 0);

export function createInitialSnapshot(nowTs?: number): TesseraSnapshot {
  // Deterministic historical epoch when nowTs is omitted so fresh installs never outrank
  // real edits from synced devices, while keeping dueDate anchored to local today.
  const anchorTs = nowTs !== undefined ? nowTs : DEFAULT_SEED_EPOCH_MS;
  const b = getTimeBounds(anchorTs);
  const tsThisWeek = b.startToday > b.startThisWeek ? b.startThisWeek + 10 * 3_600_000 : b.startThisWeek + 3_600_000;
  const tsLastWeek = b.startThisWeek - 3 * DAY_MS + 11 * 3_600_000;
  const tsThisMonth = Math.max(b.startThisMonth + 60_000, Math.min(anchorTs, b.startThisMonth + 3 * DAY_MS + 14 * 3_600_000));
  const tsEarlierYear = Math.max(b.startThisYear + 60_000, Math.min(anchorTs, b.startThisYear + 45 * DAY_MS + 9 * 3_600_000));
  const tsMidYear = Math.max(b.startThisYear + 60_000, Math.min(anchorTs, b.startThisYear + 140 * DAY_MS + 16 * 3_600_000));
  const todayIso = toLocalIsoDate(nowTs !== undefined ? nowTs : Date.now());
  const effectiveNow = anchorTs;

  const defaultExcalidrawScene = createDefaultExcalidrawScene(effectiveNow);

  return {
    schemaVersion: 1,
    updatedAt: effectiveNow,
    workspaces: [
      { id: "ws_eng", name: "Engineering", icon: "💻", colorHex: "#2563eb", isDefault: true, sortOrder: 0, createdAt: effectiveNow, updatedAt: effectiveNow },
      { id: "ws_prod", name: "Product & Design", icon: "🎨", colorHex: "#d97736", isDefault: false, sortOrder: 1, createdAt: effectiveNow, updatedAt: effectiveNow },
      { id: "ws_learn", name: "Learning", icon: "📚", colorHex: "#059669", isDefault: false, sortOrder: 2, createdAt: effectiveNow, updatedAt: effectiveNow },
      { id: "ws_life", name: "Personal", icon: "🌱", colorHex: "#7c3aed", isDefault: false, sortOrder: 3, createdAt: effectiveNow, updatedAt: effectiveNow }
    ],
    clusters: [
      { id: "c1", workspaceId: "ws_eng", name: "Core Architecture", x: 50, y: 40, w: 640, h: 520, color: "sky", updatedAt: effectiveNow },
      { id: "c2", workspaceId: "ws_prod", name: "Planning & UX", x: 730, y: 40, w: 620, h: 520, color: "amber", updatedAt: effectiveNow },
      { id: "c3", workspaceId: "ws_learn", name: "Deep Focus Rituals", x: 50, y: 600, w: 640, h: 300, color: "emerald", updatedAt: effectiveNow }
    ],
    items: createSeedItems({
      todayIso,
      effectiveNow,
      tsThisWeek,
      tsLastWeek,
      tsThisMonth,
      tsEarlierYear,
      tsMidYear
    }),
    tethers: [
      { id: "t1", workspaceId: "ws_eng", from: "n1", to: "n3", label: "drives", updatedAt: effectiveNow },
      { id: "t2", workspaceId: "ws_prod", from: "n2", to: "n4", label: "inspires", updatedAt: effectiveNow },
      { id: "t3", workspaceId: "ws_learn", from: "n5", to: "n6", label: "guides", updatedAt: effectiveNow }
    ],
    sessions: [
      {
        id: "sess_demo_1",
        itemId: "n1",
        itemKey: "TES-1",
        itemTitle: "Decouple Vitality from Workflow Status",
        workspaceId: "ws_eng",
        startTime: effectiveNow - 7_000_000,
        endTime: effectiveNow - 5_200_000,
        plannedMinutes: 30,
        actualMinutes: 30,
        interruptions: [],
        fqs: 100,
        completed: true,
        updatedAt: effectiveNow - 5_200_000
      }
    ],
    whiteboards: [
      {
        id: "wb_eng_1",
        workspaceId: "ws_eng",
        taskId: "n3",
        taskKey: "TES-3",
        name: "Cross-Platform Architecture",
        sceneJson: defaultExcalidrawScene,
        updatedAt: effectiveNow
      },
      {
        id: "wb_eng_2",
        workspaceId: "ws_eng",
        taskId: "n3",
        taskKey: "TES-3",
        name: "Release Checklist Diagram",
        sceneJson: defaultExcalidrawScene,
        updatedAt: effectiveNow
      },
      {
        id: "wb_eng_3",
        workspaceId: "ws_eng",
        taskId: "n11",
        taskKey: "TES-11",
        name: "Drive Sync State Machine",
        sceneJson: defaultExcalidrawScene,
        updatedAt: effectiveNow
      },
      {
        id: "wb_prod_1",
        workspaceId: "ws_prod",
        taskId: null,
        taskKey: null,
        name: "Warm Archival Flow Sketch",
        sceneJson: defaultExcalidrawScene,
        updatedAt: effectiveNow
      }
    ],
    boardTabs: [
      {
        id: "workflow",
        label: "Workflow",
        field: "status",
        locked: true,
        columns: WORKFLOW_STATUSES.map((s) => ({ key: s.key, label: s.label, color: s.color })),
        updatedAt: effectiveNow
      },
      {
        id: "vitality",
        label: "Vitality Maturity",
        field: "vitality",
        locked: false,
        columns: [
          { key: "spark", label: "✦ Spark", color: "var(--spark)" },
          { key: "active", label: "● Active", color: "var(--active)" },
          { key: "crystallized", label: "◆ Crystallized", color: "var(--crystal)" },
          { key: "patina", label: "◌ Patina", color: "var(--patina)" }
        ],
        updatedAt: effectiveNow
      }
    ],
    deskTabs: [
      { id: "desk_all", label: "All Clusters", clusterId: "all", locked: true, updatedAt: effectiveNow },
      { id: "desk_c1", label: "Core Architecture", clusterId: "c1", locked: false, updatedAt: effectiveNow },
      { id: "desk_c2", label: "Planning & UX", clusterId: "c2", locked: false, updatedAt: effectiveNow },
      { id: "desk_c3", label: "Deep Focus Rituals", clusterId: "c3", locked: false, updatedAt: effectiveNow }
    ]
  };
}

/** Creates a completely blank workspace snapshot with 1 default workspace and zero demo notes/boards. */
export function createBlankSnapshot(nowTs?: number): TesseraSnapshot {
  // Deterministic historical epoch when nowTs is omitted so fresh installs never outrank real cloud edits.
  const effectiveNow = nowTs !== undefined ? nowTs : DEFAULT_SEED_EPOCH_MS;
  return {
    schemaVersion: 1,
    updatedAt: effectiveNow,
    workspaces: [
      {
        id: "ws_personal",
        name: "Personal",
        icon: "🌱",
        colorHex: "#059669",
        isDefault: true,
        sortOrder: 0,
        createdAt: effectiveNow,
        updatedAt: effectiveNow
      }
    ],
    clusters: [],
    items: [],
    tethers: [],
    sessions: [],
    whiteboards: [],
    boardTabs: [
      {
        id: "workflow",
        label: "Workflow",
        field: "status",
        locked: true,
        columns: WORKFLOW_STATUSES.map((s) => ({ key: s.key, label: s.label, color: s.color })),
        updatedAt: effectiveNow
      },
      {
        id: "vitality",
        label: "Vitality Maturity",
        field: "vitality",
        locked: false,
        columns: [
          { key: "spark", label: "✦ Spark", color: "var(--spark)" },
          { key: "active", label: "● Active", color: "var(--active)" },
          { key: "crystallized", label: "◆ Crystallized", color: "var(--crystal)" },
          { key: "patina", label: "◌ Patina", color: "var(--patina)" }
        ],
        updatedAt: effectiveNow
      }
    ],
    deskTabs: [
      { id: "desk_all", label: "All Clusters", clusterId: "all", locked: true, updatedAt: effectiveNow }
    ]
  };
}
