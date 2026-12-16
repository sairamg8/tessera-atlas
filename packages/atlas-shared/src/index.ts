export type {
  AtlasAttachmentLike,
  AtlasEventMap,
  AtlasMode,
  AtlasPaneId,
  AtlasSyncResult,
  AtlasTesseraItemLike,
  AtlasTesseraSnapshotLike,
  AtlasTesseraState,
  LoreweftActions,
  LoreweftSyncStatus,
  ParsedAtlasUri,
  SyncLogEntry,
  SyncLogInput,
  SyncLogLevel,
  SyncLogSource,
  SyncSourceProgress,
  TesseraActions,
  TesseraSyncStatus
} from "./types.ts";

export { atlasBus, createAtlasBus, type AtlasShellBus } from "./bus.ts";
export { openAtlasUri, parseAtlasUri } from "./uri.ts";
export {
  ATLAS_ACTION_BLOB_PREFIX,
  ATLAS_ACTION_SYNC_FILENAME,
  ATLAS_DRIVE_FOLDER_NAME,
  ATLAS_KNOWLEDGE_BLOB_PREFIX,
  ATLAS_KNOWLEDGE_REGISTRY_FILENAME,
  ATLAS_KNOWLEDGE_WS_PREFIX,
  GOOGLE_DRIVE_FILES_API,
  GOOGLE_DRIVE_UPLOAD_API,
  buildAppDataDriveNameQuery,
  buildDriveMultipartBody,
  buildParentedDriveNameQuery,
  createDriveAuthedFetch,
  ensureAtlasDriveFolderId,
  escapeDriveQueryValue,
  type DriveFetch
} from "./drive.ts";

export { warnIgnored } from "./logger.ts";
export { diffCalendarDays, isIsoDateString, shiftLocalIsoDate, toLocalIsoDate } from "./dateIso.ts";
export { sha256HexSync } from "./sha256Fallback.ts";
export {
  base64ToBytes,
  bytesToBase64,
  hashStringFnv1a,
  inferMimeType,
  sha256DataUrl,
  sha256HexBytes,
} from "./encoding.ts";
export {
  copyTextWithNativeFallback,
  getAndroidClampedFontScale,
  getLoreweftAndroidBridge,
  getTauriInvoke,
  getTesseraAndroidBridge,
  isAndroidTauriRuntime,
  isDesktopRuntime,
  openAndroidExternalUrl,
  readAndroidNetworkOnline,
  syncAndroidSystemBarTheme,
  triggerAndroidHaptic,
  type AtlasWindowGlobals,
  type LoreweftAndroidBridge,
  type TauriInvokeFn,
  type TesseraAndroidBridge,
} from "./nativePlatform.ts";

export type {
  ClassifiedSyncError,
  ReachabilityState,
  ReachabilityStatus,
  SmartSyncPreferences,
  SyncErrorKind,
  SyncPausedReason,
  SyncRunContext,
  SyncTabAdapter,
  SyncTabId,
  SyncTabRuntimeState,
  SyncTelemetrySnapshot,
  SyncTriggerReason,
} from "./sync/types.ts";

export {
  ATLAS_SMART_SYNC_DIRTY_KEY,
  ATLAS_SMART_SYNC_PREFS_KEY,
  DEFAULT_SMART_SYNC_PREFS,
  loadPersistedDirtyTabs,
  loadSmartSyncPrefs,
  normalizeSmartSyncPrefs,
  savePersistedDirtyTabs,
  saveSmartSyncPrefs,
} from "./sync/prefs.ts";
export { ReachabilityMonitor, type ReachabilityOptions } from "./sync/reachability.ts";
export {
  classifySyncError,
  parseRetryAfterMs,
  resilientFetch,
  type ResilientFetchInit,
} from "./sync/resilientFetch.ts";
export {
  getCachedAtlasDriveFolderId,
  invalidateAtlasDriveFolderCache,
  resolveAtlasDriveFolderId,
} from "./sync/folderCache.ts";
export {
  AtlasSyncCoordinator,
  atlasSyncCoordinator,
  type CoordinatorOptions,
} from "./sync/coordinator.ts";

export { ATLAS_ERROR_EVENT, errorText, reportError, type AtlasErrorDetail } from "./errors.ts";
