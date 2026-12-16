import { idbGet, idbSet } from "./idbStore.ts";
import {
  ALL_WORKSPACES_ID,
  type ActiveFocusState,
  type AppPreferences,
  DEFAULT_MEDIA_SETTINGS,
  type DriveSyncMeta,
  type MediaSettings,
  type PersistedSyncState,
  type TesseraSnapshot,
  WORKFLOW_STATUSES,
  createBlankSnapshot,
  normalizeIsoDate,
  normalizeMediaSettings,
  sanitizeMediaFolderName,
  tickActiveFocus,
  toLocalIsoDate,
  sanitizeSnapshot
} from "@tessera/core";
import { PREFS_KEY, PREFS_UPDATED_AT_KEY } from "./clientStorageSnapshot.ts";

export function defaultPreferences(): AppPreferences {
  return {
    activeWorkspaceId: ALL_WORKSPACES_ID,
    theme: "warm",
    view: "tasks",
    tasksMode: "todos",
    timeFilter: "today",
    selectedDateIso: null,
    deskTimeFilter: "today",
    vitalityFilter: "all",
    statusFilter: "all",
    priorityFilter: "all",
    clusterFilter: "all",
    tablePageSize: 15,
    nextKeyNum: 1,
    controlsHidden: false,
    singleWipMode: true,
    autoStartNewTasks: false,
    autoStartNextTask: false,
    autoStartNextDelaySec: 10,
    autoCarryForwardTodos: true,
    expandedPlanning: false,
    showTableFocusActivity: false,
    uiDensity: "default",
    docFontSize: 16,
    activeBoardTabId: "workflow",
    activeDeskTabId: "desk_all",
    activeWhiteboardId: null,
    wbSidebarCollapsed: false,
    wbCollapsedFolders: {},
    toneSettings: {
      preset: "chime",
      customName: "",
      customDataUrl: null,
      overtimeNudge15m: false,
      alarmDurationSec: 30,
      alarmVolume: 85
    },
    mediaSettings: { ...DEFAULT_MEDIA_SETTINGS }
  };
}

export function normalizePreferences(
  parsed: Partial<AppPreferences> | null | undefined,
  opts?: { preserveSelectedDate?: boolean; todayIso?: string }
): AppPreferences {
  const defaults = defaultPreferences();
  const mergedTone = { ...defaults.toneSettings!, ...(parsed?.toneSettings ?? {}) };
  const rawVolume = mergedTone.alarmVolume;
  mergedTone.alarmVolume =
    typeof rawVolume === "number" && Number.isFinite(rawVolume)
      ? Math.max(0, Math.min(100, Math.round(rawVolume)))
      : 85;
  const rawDensity = parsed?.uiDensity;
  const uiDensity = rawDensity === "compact" || rawDensity === "default" || rawDensity === "large" ? rawDensity : "default";
  const rawDocSize = parsed?.docFontSize;
  const docFontSize =
    typeof rawDocSize === "number" && Number.isFinite(rawDocSize)
      ? Math.max(13, Math.min(22, Math.round(rawDocSize)))
      : 16;
  const validViews = new Set(["tasks", "desk", "whiteboard", "constellation", "river", "settings"]);
  const validTasksModes = new Set(["todos", "table", "board"]);
  const rawView = parsed?.view as string | undefined;
  let view: AppPreferences["view"] = defaults.view;
  let tasksMode: AppPreferences["tasksMode"] =
    parsed?.tasksMode && validTasksModes.has(parsed.tasksMode) ? parsed.tasksMode : defaults.tasksMode;
  if (rawView && validTasksModes.has(rawView)) {
    view = "tasks";
    tasksMode = rawView as AppPreferences["tasksMode"];
  } else if (rawView && validViews.has(rawView)) {
    view = rawView as AppPreferences["view"];
  }
  let unifiedTheme = parsed?.theme;
  let unifiedShowFocusAct = parsed?.showTableFocusActivity;
  let unifiedCarryForward = parsed?.autoCarryForwardTodos;
  try {
    const atlasTheme = localStorage.getItem("tessera_atlas_theme_v1");
    if (atlasTheme === "obsidian" || atlasTheme === "warm") {
      unifiedTheme = atlasTheme;
    }
    const showActRaw = localStorage.getItem("tessera_show_table_focus_activity_v1");
    if (showActRaw !== null) unifiedShowFocusAct = showActRaw !== "false";
    const carryRaw = localStorage.getItem("tessera_auto_carry_todos_v1");
    if (carryRaw !== null) unifiedCarryForward = carryRaw !== "false";
  } catch {
    // Ignore
  }
  const todayIso = opts?.todayIso ?? toLocalIsoDate(Date.now());
  const selectedDateIso = opts?.preserveSelectedDate
    ? normalizeIsoDate(parsed?.selectedDateIso, todayIso)
    : null;
  const rawPrioFilter = parsed?.priorityFilter;
  const priorityFilter: AppPreferences["priorityFilter"] =
    rawPrioFilter === "critical" || rawPrioFilter === "high" || rawPrioFilter === "medium" || rawPrioFilter === "low"
      ? rawPrioFilter
      : "all";
  return {
    ...defaults,
    ...(parsed ?? {}),
    priorityFilter,
    selectedDateIso,
    theme: unifiedTheme === "obsidian" ? "obsidian" : "warm",
    ...(unifiedShowFocusAct !== undefined ? { showTableFocusActivity: unifiedShowFocusAct } : {}),
    ...(unifiedCarryForward !== undefined ? { autoCarryForwardTodos: unifiedCarryForward } : {}),
    view,
    tasksMode,
    uiDensity,
    docFontSize,
    toneSettings: mergedTone,
    mediaSettings: normalizeMediaSettings(parsed?.mediaSettings)
  };
}

export function loadPreferences(): AppPreferences {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) return normalizePreferences(JSON.parse(raw) as Partial<AppPreferences>);
  } catch {
    // Use defaults
  }
  return normalizePreferences(null);
}

export async function loadPreferencesFromIdb(): Promise<{ prefs: AppPreferences; updatedAt: number } | null> {
  const stored = await idbGet<unknown>(PREFS_KEY);
  if (!stored || typeof stored !== "object") return null;
  const wrapped = stored as { prefs?: Partial<AppPreferences>; updatedAt?: number };
  if (wrapped.prefs && typeof wrapped.prefs === "object") {
    return { prefs: normalizePreferences(wrapped.prefs), updatedAt: typeof wrapped.updatedAt === "number" && Number.isFinite(wrapped.updatedAt) ? wrapped.updatedAt : 0 };
  }
  return { prefs: normalizePreferences(stored as Partial<AppPreferences>), updatedAt: 0 };
}

export function loadPreferencesUpdatedAt(): number {
  try {
    const raw = localStorage.getItem(PREFS_UPDATED_AT_KEY);
    if (raw !== null) { const value = Number(raw); return Number.isFinite(value) ? value : 0; }
    return localStorage.getItem(PREFS_KEY) ? 0 : -1;
  } catch { return -1; }
}

export function savePreferences(prefs: AppPreferences): void {
  const updatedAt = Date.now();
  // selectedDateIso is an ephemeral Focus Activity drill-down and must not persist across restarts
  const persisted: AppPreferences = { ...prefs, selectedDateIso: null };
  void idbSet(PREFS_KEY, { prefs: persisted, updatedAt });
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(persisted));
    localStorage.setItem(PREFS_UPDATED_AT_KEY, String(updatedAt));
  } catch {
    // IndexedDB retains larger preference payloads such as uploaded custom tones.
  }
}
