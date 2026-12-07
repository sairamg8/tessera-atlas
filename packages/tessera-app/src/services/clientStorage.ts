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
export { DEFAULT_MEDIA_SETTINGS, normalizeMediaSettings, sanitizeMediaFolderName };
import { idbGet, idbSet } from "./idbStore.ts";
import { getTauriInvoke } from "./nativeBridge.ts";

let nativeSnapshotTimer: ReturnType<typeof setTimeout> | null = null;
let nativeSyncStateTimer: ReturnType<typeof setTimeout> | null = null;
let pendingNativeSnapshot: TesseraSnapshot | null = null;
let pendingNativeSyncState: PersistedSyncState | null = null;

function scheduleNativeSnapshotSave(snapshot: TesseraSnapshot): void {
  const invoke = getTauriInvoke();
  if (!invoke) return;
  pendingNativeSnapshot = snapshot;
  if (nativeSnapshotTimer) clearTimeout(nativeSnapshotTimer);
  nativeSnapshotTimer = setTimeout(() => {
    nativeSnapshotTimer = null;
    const snap = pendingNativeSnapshot;
    pendingNativeSnapshot = null;
    if (!snap) return;
    void invoke("tessera_save_snapshot", { snapshotJson: JSON.stringify(snap) }).catch(() => {});
  }, 250);
}

function scheduleNativeSyncStateSave(syncState: PersistedSyncState): void {
  const invoke = getTauriInvoke();
  if (!invoke) return;
  pendingNativeSyncState = syncState;
  if (nativeSyncStateTimer) clearTimeout(nativeSyncStateTimer);
  nativeSyncStateTimer = setTimeout(() => {
    nativeSyncStateTimer = null;
    const st = pendingNativeSyncState;
    pendingNativeSyncState = null;
    if (!st) return;
    void invoke("tessera_save_sync_state", { syncStateJson: JSON.stringify(st) }).catch(() => {});
  }, 250);
}

export async function flushNativeSnapshotSaves(
  latestSnapshot?: TesseraSnapshot,
  latestSyncState?: PersistedSyncState
): Promise<void> {
  const invoke = getTauriInvoke();
  if (!invoke) return;
  if (nativeSnapshotTimer) {
    clearTimeout(nativeSnapshotTimer);
    nativeSnapshotTimer = null;
  }
  if (nativeSyncStateTimer) {
    clearTimeout(nativeSyncStateTimer);
    nativeSyncStateTimer = null;
  }
  const snap = latestSnapshot ?? pendingNativeSnapshot;
  const syncSt = latestSyncState ?? pendingNativeSyncState;
  pendingNativeSnapshot = null;
  pendingNativeSyncState = null;
  await Promise.all([
    snap ? invoke("tessera_save_snapshot", { snapshotJson: JSON.stringify(snap) }).catch(() => {}) : Promise.resolve(),
    syncSt ? invoke("tessera_save_sync_state", { syncStateJson: JSON.stringify(syncSt) }).catch(() => {}) : Promise.resolve()
  ]);
}

export async function loadSnapshotFromNative(): Promise<TesseraSnapshot | null> {
  const invoke = getTauriInvoke();
  if (!invoke) return null;
  try {
    const raw = await invoke<string | null>("tessera_load_snapshot");
    const parsed = parseStoredSnapshot(raw);
    return parsed ? normalizeSnapshot(sanitizeSnapshot(parsed)) : null;
  } catch {
    return null;
  }
}

export async function loadSyncStateFromNative(): Promise<PersistedSyncState | null> {
  const invoke = getTauriInvoke();
  if (!invoke) return null;
  try {
    const raw = await invoke<string | null>("tessera_load_sync_state");
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedSyncState>;
    if (!parsed || typeof parsed !== "object") return null;
    return {
      ...loadSyncState(),
      ...parsed
    };
  } catch {
    return null;
  }
}

export const SNAPSHOT_STORAGE_KEY = "tessera_flow_snapshot_v1";
export const SYNC_STATE_STORAGE_KEY = "tessera_flow_sync_state_v1";
export const PREFS_STORAGE_KEY = "tessera_flow_prefs_v1";
export const FOCUS_STORAGE_KEY = "tessera_flow_active_focus_v1";
export const FOCUS_UPDATED_AT_STORAGE_KEY = "tessera_flow_active_focus_updated_at_v1";
export const DRIVE_STORAGE_KEY = "tessera_flow_drive_meta_v1";
const SNAPSHOT_KEY = SNAPSHOT_STORAGE_KEY;
const SYNC_STATE_KEY = SYNC_STATE_STORAGE_KEY;
const PREFS_KEY = PREFS_STORAGE_KEY;
const FOCUS_KEY = FOCUS_STORAGE_KEY;
const FOCUS_UPDATED_AT_KEY = FOCUS_UPDATED_AT_STORAGE_KEY;
const PREFS_UPDATED_AT_KEY = "tessera_flow_prefs_updated_at_v1";
const DRIVE_KEY = DRIVE_STORAGE_KEY;

function normalizeSnapshot(parsed: TesseraSnapshot): TesseraSnapshot {
  const seed = createBlankSnapshot();
  const boardTabs = parsed.boardTabs?.length ? parsed.boardTabs : seed.boardTabs;
  const upgradedTabs = boardTabs?.map((tab) => {
    if (tab.id !== "workflow") return tab;
    const keys = new Set(tab.columns.map((c) => c.key));
    if (keys.has("on_hold") && keys.has("blocked")) return tab;
    const extra = WORKFLOW_STATUSES.filter((s) => !keys.has(s.key)).map((s) => ({
      key: s.key,
      label: s.label,
      color: s.color
    }));
    const doneIdx = tab.columns.findIndex((c) => c.key === "done");
    if (doneIdx === -1) return { ...tab, columns: [...tab.columns, ...extra] };
    return {
      ...tab,
      columns: [...tab.columns.slice(0, doneIdx), ...extra, ...tab.columns.slice(doneIdx)]
    };
  });
  return {
    ...seed,
    ...parsed,
    boardTabs: upgradedTabs,
    deskTabs: parsed.deskTabs?.length ? parsed.deskTabs : seed.deskTabs
  };
}

function parseStoredSnapshot(raw: string | null): TesseraSnapshot | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as TesseraSnapshot;
    if (parsed && Array.isArray(parsed.workspaces) && Array.isArray(parsed.items)) {
      return parsed;
    }
  } catch {
    // Ignore malformed localStorage snapshot JSON
  }
  return null;
}

export function hasLocalSnapshot(): boolean {
  try {
    return parseStoredSnapshot(localStorage.getItem(SNAPSHOT_KEY)) !== null;
  } catch {
    return false;
  }
}

export function loadSnapshot(): TesseraSnapshot {
  try {
    const parsed = parseStoredSnapshot(localStorage.getItem(SNAPSHOT_KEY));
    if (parsed) {
      return normalizeSnapshot(sanitizeSnapshot(parsed));
    }
  } catch {
    // Fallback to clean blank snapshot
  }
  return createBlankSnapshot();
}

export async function loadSnapshotFromIdb(): Promise<TesseraSnapshot | null> {
  const stored = await idbGet<TesseraSnapshot>(SNAPSHOT_KEY);
  if (stored && Array.isArray(stored.workspaces) && Array.isArray(stored.items)) {
    return normalizeSnapshot(sanitizeSnapshot(stored));
  }
  return null;
}

export function saveSnapshot(snapshot: TesseraSnapshot): {
  ok: boolean;
  quotaExceeded?: boolean;
  idbPromise: Promise<boolean>;
} {
  const idbPromise = idbSet(SNAPSHOT_KEY, snapshot);
  scheduleNativeSnapshotSave(snapshot);
  try {
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(snapshot));
    return { ok: true, idbPromise };
  } catch (err) {
    const isQuota =
      err instanceof DOMException && (err.name === "QuotaExceededError" || err.code === 22 || err.code === 1014);
    return { ok: false, quotaExceeded: isQuota, idbPromise };
  }
}

export function loadSyncState(): PersistedSyncState {
  const fallbackId =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? `web_${crypto.randomUUID().slice(0, 8)}`
      : `web_${Math.random().toString(36).slice(2, 10)}`;
  const defaults: PersistedSyncState = {
    deviceId: fallbackId,
    localSeq: 0,
    lastSyncedSeq: 0,
    lastSyncedFileId: null,
    lastSyncedRevId: null,
    baseSnapshot: null
  };
  try {
    const raw = localStorage.getItem(SYNC_STATE_KEY);
    if (raw) {
      return { ...defaults, ...(JSON.parse(raw) as Partial<PersistedSyncState>) };
    }
  } catch {
    // Use defaults
  }
  return defaults;
}

export async function loadSyncStateFromIdb(): Promise<PersistedSyncState | null> {
  return idbGet<PersistedSyncState>(SYNC_STATE_KEY);
}

export function saveSyncState(syncState: PersistedSyncState): void {
  void idbSet(SYNC_STATE_KEY, syncState);
  scheduleNativeSyncStateSave(syncState);
  try {
    localStorage.setItem(SYNC_STATE_KEY, JSON.stringify(syncState));
  } catch {
    // IndexedDB still persists baseSnapshot cleanly even if localStorage is full
  }
}

function defaultPreferences(): AppPreferences {
  return {
    activeWorkspaceId: ALL_WORKSPACES_ID,
    theme: "warm",
    view: "table",
    timeFilter: "today",
    selectedDateIso: null,
    deskTimeFilter: "today",
    vitalityFilter: "all",
    statusFilter: "all",
    clusterFilter: "all",
    tablePageSize: 15,
    nextKeyNum: 1,
    controlsHidden: false,
    singleWipMode: true,
    autoStartNewTasks: true,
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
  const validViews = new Set(["table", "board", "desk", "whiteboard", "constellation", "river", "settings"]);
  const view = parsed?.view && validViews.has(parsed.view) ? parsed.view : defaults.view;
  let unifiedTheme = parsed?.theme;
  try {
    const atlasTheme = localStorage.getItem("tessera_atlas_theme_v1");
    if (atlasTheme === "obsidian" || atlasTheme === "warm") {
      unifiedTheme = atlasTheme;
    }
  } catch {
    // Ignore
  }
  const todayIso = opts?.todayIso ?? toLocalIsoDate(Date.now());
  const selectedDateIso = opts?.preserveSelectedDate
    ? normalizeIsoDate(parsed?.selectedDateIso, todayIso)
    : null;
  return {
    ...defaults,
    ...(parsed ?? {}),
    selectedDateIso,
    theme: unifiedTheme === "obsidian" ? "obsidian" : "warm",
    view,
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
  return defaultPreferences();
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

export function loadActiveFocus(): ActiveFocusState | null {
  try {
    const raw = localStorage.getItem(FOCUS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ActiveFocusState>;
      if (parsed && typeof parsed.itemId === "string" && parsed.itemId) {
        const now = Date.now();
        const isRunning = Boolean(parsed.running);
        const finiteNum = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
        const plannedSec = Math.max(1, finiteNum(parsed.plannedSec, 1500));
        const activeElapsedSec = Math.max(0, finiteNum(parsed.activeElapsedSec, 0));
        const accumulatedActiveMs = Math.max(0, finiteNum(parsed.accumulatedActiveMs, activeElapsedSec * 1000));
        const restored: ActiveFocusState = {
          itemId: parsed.itemId,
          workspaceId: typeof parsed.workspaceId === "string" ? parsed.workspaceId : "ws_eng",
          plannedSec,
          remainingSec: Math.max(0, finiteNum(parsed.remainingSec, plannedSec)),
          overtimeSec: Math.max(0, finiteNum(parsed.overtimeSec, 0)),
          isOvertime: Boolean(parsed.isOvertime),
          completedSoundPlayed: Boolean(parsed.completedSoundPlayed),
          activeElapsedSec,
          accumulatedActiveMs,
          lastResumedAt: isRunning ? finiteNum(parsed.lastResumedAt, now) : null,
          deviceId: typeof parsed.deviceId === "string" ? parsed.deviceId : "web",
          running: isRunning,
          startedAt: finiteNum(parsed.startedAt, now),
          lastPauseAt: isRunning ? null : (typeof parsed.lastPauseAt === "number" && Number.isFinite(parsed.lastPauseAt) ? parsed.lastPauseAt : null),
          interruptions: Array.isArray(parsed.interruptions) ? parsed.interruptions : []
        };
        return isRunning ? tickActiveFocus(restored, now).next : restored;
      }
    }
  } catch {
    // Ignore
  }
  return null;
}

export function loadActiveFocusUpdatedAt(fallback = 0): number {
  try {
    const value = Number(localStorage.getItem(FOCUS_UPDATED_AT_KEY));
    return Number.isFinite(value) ? Math.max(fallback, value) : fallback;
  } catch { return fallback; }
}

export function saveActiveFocusUpdatedAt(updatedAt: number): void {
  try { localStorage.setItem(FOCUS_UPDATED_AT_KEY, String(updatedAt)); } catch { /* Snapshot timestamp remains a fallback. */ }
}

export function saveActiveFocus(focus: ActiveFocusState | null): void {
  try {
    if (!focus) localStorage.removeItem(FOCUS_KEY);
    else localStorage.setItem(FOCUS_KEY, JSON.stringify(focus));
  } catch {
    // Ignore
  }
}

export function loadDriveMeta(): DriveSyncMeta {
  const defaults: DriveSyncMeta = {
    connected: false,
    accountEmail: null,
    clientId: "",
    oauthMode: "device_code",
    conflictPolicy: "auto",
    lastSyncedAt: null,
    syncCount: 0
  };
  try {
    const raw = localStorage.getItem(DRIVE_KEY);
    if (raw) return { ...defaults, ...(JSON.parse(raw) as Partial<DriveSyncMeta>) };
  } catch {
    // Ignore
  }
  return defaults;
}

export function saveDriveMeta(meta: DriveSyncMeta): void {
  try {
    localStorage.setItem(DRIVE_KEY, JSON.stringify(meta));
  } catch {
    // Ignore
  }
}

