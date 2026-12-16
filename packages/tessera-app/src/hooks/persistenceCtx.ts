import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { ActiveFocusState, AppPreferences, DriveSyncMeta, PersistedSyncState, TesseraSnapshot } from "@tessera/core";

export interface AppPersistenceDependencies {
  snapshot: TesseraSnapshot;
  setRawSnapshot: Dispatch<SetStateAction<TesseraSnapshot>>;
  syncState: PersistedSyncState;
  setSyncState: Dispatch<SetStateAction<PersistedSyncState>>;
  prefs: AppPreferences;
  setPrefs: Dispatch<SetStateAction<AppPreferences>>;
  storageHydrated: boolean;
  setStorageHydrated: Dispatch<SetStateAction<boolean>>;
  setOauthStatusReady: Dispatch<SetStateAction<boolean>>;
  activeFocus: ActiveFocusState | null;
  setActiveFocus: Dispatch<SetStateAction<ActiveFocusState | null>>;
  driveMeta: DriveSyncMeta;
  setDriveMeta: Dispatch<SetStateAction<DriveSyncMeta>>;
  syncStateRef: MutableRefObject<PersistedSyncState>;
  snapshotRef: MutableRefObject<TesseraSnapshot>;
  activeFocusUpdatedAtRef: MutableRefObject<number>;
  setLocalOAuthConfigured: Dispatch<SetStateAction<boolean>>;
  oauthTokenRef: MutableRefObject<{ accessToken: string; expiresAt: number } | null>;
  quotaWarnedRef: MutableRefObject<boolean>;
  showToast: (message: string) => void;
}

/** Dependencies plus the shared "last remote value" bookkeeping refs used by the persistence effects. */
export interface PersistenceCtx extends AppPersistenceDependencies {
  mountPrefsRef: MutableRefObject<AppPreferences>;
  prefsRef: MutableRefObject<AppPreferences>;
  prefsDirtyBeforeHydrationRef: MutableRefObject<boolean>;
  activeFocusRef: MutableRefObject<ActiveFocusState | null>;
  lastRemoteSnapshotRef: MutableRefObject<TesseraSnapshot | null>;
  lastRemoteSyncStateRef: MutableRefObject<PersistedSyncState | null>;
  lastRemotePrefsRef: MutableRefObject<AppPreferences | null>;
  lastRemoteFocusRef: MutableRefObject<ActiveFocusState | null | undefined>;
  lastRemoteDriveMetaRef: MutableRefObject<DriveSyncMeta | null>;
  lastSeenFocusSigRef: MutableRefObject<string>;
}
