import { isDesktopRuntime } from "../lib/nativeVault.ts";
import type {
  CanvasBoard,
  FontPreset,
  NoteStatus,
  SavedCollection,
  ThemeMode,
  TypographySettings,
  WorkspaceRecord,
} from "../types/vault.ts";

export const MAX_FOLDER_DEPTH = 8;

export const DEFAULT_TYPOGRAPHY: TypographySettings = {
  fontPreset: "humanist",
  fontSize: 16,
  lineHeight: 1.74,
  measure: "70ch",
  uiScale: "auto",
};

export const WORKSPACE_ACCENT_COLORS = [
  "#d49b54",
  "#4aa38b",
  "#5b8def",
  "#a371f7",
  "#e06c75",
  "#e5a93c",
  "#3fb950",
];

export const WORKSPACE_ICONS = ["🧭", "📚", "🚀", "🧠", "🔬", "🎨", "💼", "🌿", "⚡", "🏛️"];

export const FONT_PRESET_MAP: Record<
  FontPreset,
  { label: string; sub: string; cssVar: string; tracking: string }
> = {
  humanist: {
    label: "Humanist",
    sub: "Inter · Crisp Sans",
    cssVar: "var(--font-humanist)",
    tracking: "-0.011em",
  },
  editorial: {
    label: "Editorial",
    sub: "Newsreader · Serif",
    cssVar: "var(--font-editorial)",
    tracking: "-0.002em",
  },
  geometric: {
    label: "Geometric",
    sub: "Plus Jakarta · Soft",
    cssVar: "var(--font-geometric)",
    tracking: "-0.008em",
  },
  mono: {
    label: "Writer Mono",
    sub: "JetBrains Mono",
    cssVar: "var(--font-mono)",
    tracking: "-0.015em",
  },
};

export const THEME_OPTIONS: Array<{
  id: ThemeMode;
  label: string;
  desc: string;
  swatchBg: string;
  swatchFg: string;
  swatchAccent: string;
}> = [
  {
    id: "light",
    label: "Light",
    desc: "Warm off-white, low glare",
    swatchBg: "#f3f1ec",
    swatchFg: "#26262a",
    swatchAccent: "#b45309",
  },
  {
    id: "dark",
    label: "Dusk",
    desc: "Soft graphite dark, easy on the eyes",
    swatchBg: "#1f2023",
    swatchFg: "#e4e2dc",
    swatchAccent: "#eba94a",
  },
];

export const STATUS_ORDER: NoteStatus[] = ["backlog", "in-progress", "done"];

export const DEMO_NOTE_IDS = new Set([
  "01JE5X9K2M",
  "01JE5X9K3P",
  "01JE5X9K4R",
  "01JE5X9K5T",
  "01JE5X9K6V",
]);

export const DEMO_NOTE_KEYS = new Set([
  "Projects::Loreweft Architecture",
  "Projects::Google Drive E2EE Sync",
  "Knowledge::Typography & Reading Comfort",
  "Knowledge::Local-First Software",
  "Daily::2026-12-03",
  "Daily::2026-12-02",
]);

export const DEMO_CANVAS_NODE_IDS = new Set(["c1", "c2", "c3", "c4"]);
export const DEMO_CANVAS_EDGE_IDS = new Set(["e1", "e2", "e3"]);

export function makeDefaultCollections(): SavedCollection[] {
  return [
    { id: "col_all", name: "All Notes", filterStatus: "all", viewMode: "table" },
    { id: "col_active", name: "In Progress", filterStatus: "in-progress", viewMode: "kanban" },
    { id: "col_fav", name: "Favorites", onlyFavorites: true, viewMode: "table" },
  ];
}

export function makeDefaultBoard(id = "board_main"): CanvasBoard {
  return {
    id,
    name: "Main Canvas",
    nodes: [],
    edges: [],
    updatedAt: Date.now(),
  };
}

export const DEFAULT_WORKSPACE: WorkspaceRecord = {
  id: "ws_default",
  name: "Personal Lore",
  icon: "🧭",
  accentColor: "#d49b54",
  storageKind: isDesktopRuntime() ? "local-folder" : "browser-local",
  path: null,
  attachmentsDir: "Assets",
  pinned: true,
  createdAt: Date.now(),
  lastOpenedAt: Date.now(),
};
