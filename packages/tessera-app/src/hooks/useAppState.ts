import { useCallback, useEffect, useRef, useState } from "react";
import { atlasSyncCoordinator } from "@atlas/shared";
import type {
  ActiveFocusState,
  Attachment,
  DriveSyncMeta,
  PersistedSyncState,
  SyncConflict,
  TesseraItem,
  TesseraSnapshot,
  ToneSettings
} from "@tessera/core";
import {
  loadActiveFocus,
  loadActiveFocusUpdatedAt,
  loadDriveMeta,
  loadPendingDeviceAuth,
  loadPreferences,
  loadSnapshot,
  loadSyncState
} from "../services/storage";
import type { PendingDeviceAuth } from "../services/storage";
import type { DialogConfig, DialogResult } from "../components/modalTypes";

export interface ShowToastOptions {
  durationMs?: number;
  actionLabel?: string;
  onAction?: () => void;
}

export interface ToastPayload {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

export const DEFAULT_TONES: ToneSettings = {
  preset: "chime",
  customName: "",
  customDataUrl: null,
  overtimeNudge15m: false
};

export function useAppState() {
  const [snapshot, setRawSnapshot] = useState<TesseraSnapshot>(() => loadSnapshot());
  const [syncState, setSyncState] = useState<PersistedSyncState>(() => loadSyncState());
  const [prefs, setPrefs] = useState(() => loadPreferences());
  const [activeFocus, setActiveFocus] = useState<ActiveFocusState | null>(() => {
    const loaded = loadActiveFocus();
    if (!loaded) return null;
    const loadedSnap = loadSnapshot();
    const explicitlyDeleted = loadedSnap.items.some((it) => it.id === loaded.itemId && Boolean(it.deletedAt));
    return explicitlyDeleted ? null : loaded;
  });
  const [driveMeta, setDriveMeta] = useState<DriveSyncMeta>(() => loadDriveMeta());
  const [ambientPlaying, setAmbientPlaying] = useState(false);

  const [zenTarget, setZenTarget] = useState<{ item: TesseraItem; isNew: boolean; openToken?: number } | null>(null);
  const zenDirtyRef = useRef(false);
  const [saveSignal, setSaveSignal] = useState(0);

  const [cmdOpen, setCmdOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [tonesOpen, setTonesOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState(false);
  const [storageHydrated, setStorageHydrated] = useState(false);
  const [oauthStatusReady, setOauthStatusReady] = useState(false);
  const [isOnline, setIsOnline] = useState(() => atlasSyncCoordinator.getTelemetry().reachability.online);
  const [localOAuthConfigured, setLocalOAuthConfigured] = useState(false);
  const localOAuthConfiguredRef = useRef(false);
  localOAuthConfiguredRef.current = localOAuthConfigured;
  const [pendingDeviceAuth, setPendingDeviceAuth] = useState<PendingDeviceAuth | null>(() => loadPendingDeviceAuth());
  const devicePrompt = pendingDeviceAuth
    ? { userCode: pendingDeviceAuth.userCode, verificationUrl: pendingDeviceAuth.verificationUrl }
    : null;
  const oauthTokenRef = useRef<{ accessToken: string; expiresAt: number } | null>(null);

  const syncStateRef = useRef(syncState);
  syncStateRef.current = syncState;
  const pendingSync = syncState.localSeq > syncState.lastSyncedSeq;
  const syncInFlightRef = useRef(false);
  const pendingResyncRef = useRef(false);
  const retryTimerRef = useRef<number | null>(null);
  const backoffAttemptRef = useRef(0);
  const lastPullAtRef = useRef(0);
  const activeFocusUpdatedAtRef = useRef<number>(loadActiveFocusUpdatedAt(snapshot.activeFocusUpdatedAt ?? 0));
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const [pendingConflicts, setPendingConflicts] = useState<SyncConflict[]>([]);

  // All user-initiated snapshot mutations bump localSeq deterministically (skipping no-op updaters, pure updater for StrictMode)
  const setSnapshot = useCallback((updater: Parameters<typeof setRawSnapshot>[0]) => {
    let changed = false;
    setRawSnapshot((prev) => {
      const next = typeof updater === "function" ? updater(prev) : updater;
      if (next === prev) return prev;
      changed = true;
      return next;
    });
    if (changed) {
      setSyncState((s) => ({ ...s, localSeq: s.localSeq + 1 }));
    }
  }, []);
  const [previewAttachment, setPreviewAttachment] = useState<Attachment | null>(null);
  const [boardWizardPreset, setBoardWizardPreset] = useState<{
    wsId?: string;
    taskId?: string | null;
    taskKey?: string | null;
    defaultTitle?: string;
  } | null>(null);
  const [boardWizardOpen, setBoardWizardOpen] = useState(false);
  const [toast, setToast] = useState<ToastPayload | null>(null);

  const [dialogConfig, setDialogConfig] = useState<DialogConfig | null>(null);
  const dialogResolverRef = useRef<((res: DialogResult | null) => void) | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const activeFocusRef = useRef<ActiveFocusState | null>(activeFocus);
  activeFocusRef.current = activeFocus;
  const quotaWarnedRef = useRef(false);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  }, []);

  const showToast = useCallback((msg: string, opts?: ShowToastOptions) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    const payload: ToastPayload = {
      message: msg,
      actionLabel: opts?.actionLabel,
      onAction: opts?.onAction
    };
    setToast(payload);
    const duration = opts?.durationMs ?? (opts?.actionLabel ? 4000 : 2700);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToast((cur) => (cur === payload ? null : cur));
    }, duration);
  }, []);

  const askDialog = useCallback((cfg: DialogConfig): Promise<DialogResult | null> => {
    if (dialogResolverRef.current) {
      dialogResolverRef.current(null);
      dialogResolverRef.current = null;
    }
    return new Promise((resolve) => {
      dialogResolverRef.current = resolve;
      setDialogConfig(cfg);
    });
  }, []);

  const closeDialog = useCallback((result: DialogResult | null) => {
    setDialogConfig(null);
    dialogResolverRef.current?.(result);
    dialogResolverRef.current = null;
  }, []);


  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      if (dialogResolverRef.current) {
        dialogResolverRef.current(null);
        dialogResolverRef.current = null;
      }
    };
  }, []);

  return {
    snapshot, setRawSnapshot, syncState, setSyncState, prefs, setPrefs,
    activeFocus, setActiveFocus, driveMeta, setDriveMeta, ambientPlaying, setAmbientPlaying,
    zenTarget, setZenTarget, zenDirtyRef, saveSignal, setSaveSignal,
    cmdOpen, setCmdOpen, syncOpen, setSyncOpen, tonesOpen, setTonesOpen, syncing, setSyncing, syncError, setSyncError, storageHydrated, setStorageHydrated, oauthStatusReady, setOauthStatusReady,
    isOnline, setIsOnline, localOAuthConfigured, setLocalOAuthConfigured, localOAuthConfiguredRef,
    pendingDeviceAuth, setPendingDeviceAuth, devicePrompt, oauthTokenRef,
    syncStateRef, pendingSync, syncInFlightRef, pendingResyncRef, retryTimerRef, backoffAttemptRef,
    lastPullAtRef, activeFocusUpdatedAtRef, snapshotRef, pendingConflicts, setPendingConflicts,
    setSnapshot, previewAttachment, setPreviewAttachment, boardWizardPreset, setBoardWizardPreset,
    boardWizardOpen, setBoardWizardOpen, toast, setToast, dismissToast, dialogConfig, setDialogConfig,
    dialogResolverRef, activeFocusRef, quotaWarnedRef, showToast, askDialog, closeDialog
  };
}
