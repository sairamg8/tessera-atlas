import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { atlasBus } from "@atlas/shared";
import { useAtlasNavigation } from "./hooks/useAtlasNavigation";
import { createBlankSnapshot, enterOvertime, rollOverOverdueItems, toLocalIsoDate, type Attachment, type TaskStatus, type TesseraItem, type VitalityState } from "@tessera/core";
import { consumePendingAndroidFocusActions } from "./services/nativeBridge";
import { replayPendingNativeFocusActions } from "./hooks/nativeFocusReconcile";
import { AudioEngine } from "./services/audio";
import { updateDocumentFocusTitle } from "./services/webNotifications";
import { createLocalId } from "./services/createLocalId";
import { useAtlasBridge } from "./hooks/useAtlasBridge";
import { useFocusActions } from "./hooks/useFocusActions";
import { useBreakTimer } from "./hooks/useBreakTimer";
import { useAppState, DEFAULT_TONES } from "./hooks/useAppState";
import { useItemUpdate } from "./hooks/useItemUpdate";
import { useItemCreation } from "./hooks/useItemCreation";
import { useZenDraftActions } from "./hooks/useZenDraftActions";
import { useWorkspaceData } from "./hooks/useWorkspaceData";
import { useLocalDayKey } from "./hooks/useLocalDayKey";
import { useAppPersistence } from "./hooks/useAppPersistence";
import { useFocusTicker } from "./hooks/useFocusTicker";
import { useTaskDueAlerts } from "./hooks/useTaskDueAlerts";
import { useAppShortcuts } from "./hooks/useAppShortcuts";
import { useDriveSync } from "./hooks/useDriveSync";
import { useDriveSyncEffects } from "./hooks/useDriveSyncEffects";
import { useDeviceCodePolling } from "./hooks/useDeviceCodePolling";
import { useFocusPlatform } from "./hooks/useFocusPlatform";
import { useAndroidBackHandler } from "./hooks/useAndroidBackHandler";
import { useAndroidUi } from "./hooks/useAndroidUi";
import { useSnapshotRestore } from "./hooks/useSnapshotRestore";
import { useWorkspaceReset } from "./hooks/useWorkspaceReset";
import { SyncOverlays } from "./components/SyncOverlays";
import { AppStage } from "./components/AppStage";
import { AppChrome } from "./components/AppChrome";
import { AndroidBottomNav } from "./components/AndroidBottomNav";
import { AndroidFab } from "./components/AndroidFab";
import { ConflictOverlay } from "./components/ConflictOverlay";
import { FocusCompleteModal } from "./components/FocusCompleteModal";
import { AppDialogModal, AttachmentPreviewModal, CommandPaletteModal, NewBoardWizardModal, ToneSettingsModal } from "./components/Modals";

export function App({ isActive = true }: { isActive?: boolean } = {}) {
  const appRootRef = useRef<HTMLDivElement | null>(null);
  const {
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
    activeFocusRef, quotaWarnedRef, showToast, askDialog, closeDialog
  } = useAppState();

  const { lastSeenFocusSigRef } = useAppPersistence({
    snapshot, setRawSnapshot, syncState, setSyncState, prefs, setPrefs, storageHydrated, setStorageHydrated, setOauthStatusReady, activeFocus, setActiveFocus,
    driveMeta, setDriveMeta, syncStateRef, snapshotRef, activeFocusUpdatedAtRef,
    setLocalOAuthConfigured, oauthTokenRef, quotaWarnedRef, showToast
  });

  const toneSettings = prefs.toneSettings ?? DEFAULT_TONES;
  const [remoteCompletionNotice, setRemoteCompletionNotice] = useState<{
    itemId: string;
    itemKey: string;
    itemTitle: string;
    elapsedMin: number;
  } | null>(null);
  const handleRemoteTickerComplete = useCallback(
    (info: { itemId: string; plannedSec: number }) => {
      const target = snapshotRef.current.items.find((it) => it.id === info.itemId);
      setRemoteCompletionNotice({
        itemId: info.itemId,
        itemKey: target?.key ?? "Task",
        itemTitle: target?.title ?? "Focus task",
        elapsedMin: Math.max(1, Math.round(info.plannedSec / 60))
      });
    },
    [snapshotRef]
  );

  const drainPendingNativeActionsRef = useRef<() => void>(() => {});
  useTaskDueAlerts({
    items: snapshot.items,
    soundEnabled: true,
    toneSettings,
    onShowToast: showToast,
    onSelectItem: (id) => void openItemInZen(id)
  });

  const { alarmState, stopAllAlarms } = useFocusTicker(
    activeFocus,
    setActiveFocus,
    toneSettings,
    showToast,
    activeFocusRef,
    syncState.deviceId,
    handleRemoteTickerComplete,
    () => drainPendingNativeActionsRef.current()
  );

  const [dismissedCompletionKey, setDismissedCompletionKey] = useState<string | null>(null);
  const isRemoteOwnedFocus = Boolean(activeFocus?.deviceId && activeFocus.deviceId !== syncState.deviceId);
  const completionKey =
    activeFocus &&
    !activeFocus.running &&
    activeFocus.completedSoundPlayed &&
    activeFocus.remainingSec === 0 &&
    !activeFocus.isOvertime
      ? `${activeFocus.itemId}:${activeFocus.plannedSec}`
      : null;

  useEffect(() => {
    if (!completionKey) {
      setDismissedCompletionKey(null);
    }
  }, [completionKey]);

  const focusCompleteOpen = Boolean(completionKey && !isRemoteOwnedFocus && dismissedCompletionKey !== completionKey);
  const handleDismissFocusComplete = useCallback(() => {
    stopAllAlarms();
    if (completionKey) setDismissedCompletionKey(completionKey);
  }, [completionKey, stopAllAlarms]);

  const attemptCloseZen = useAppShortcuts({
    isActive, appRootRef,
    zenDirtyRef, zenTarget, setZenTarget, setSaveSignal, setCmdOpen, setSyncOpen,
    setTonesOpen, setBoardWizardOpen, setPendingConflicts, setPreviewAttachment,
    setPrefs, dialogConfig, closeDialog, askDialog, cmdOpen, syncOpen, tonesOpen,
    boardWizardOpen, hasConflicts: pendingConflicts.length > 0,
    hasPreviewAttachment: Boolean(previewAttachment),
    focusCompleteOpen,
    deviceAuthLocked: Boolean(devicePrompt),
    onDismissFocusComplete: handleDismissFocusComplete
  });

  const { workspaceItems, workspaceClusters, workspaceSessions, overdueItems, filteredItems } = useWorkspaceData(snapshot, prefs);
  const {
    activeBreak,
    breakPrompt,
    offerBreak,
    startBreak,
    toggleBreak,
    extendBreak,
    dismissBreak,
    dismissBreakPrompt
  } = useBreakTimer(activeFocus, toneSettings, showToast);

  const handleRollOverOverdue = useCallback(() => {
    if (!overdueItems.length) return;
    const now = Date.now();
    const todayIso = toLocalIsoDate(now);
    const rolloverOpts = { workspaceId: prefs.activeWorkspaceId };
    const preview = rollOverOverdueItems(snapshotRef.current.items, todayIso, now, rolloverOpts);
    if (preview.carriedCount === 0) return;
    setSnapshot((prev) => {
      const next = rollOverOverdueItems(prev.items, todayIso, now, rolloverOpts);
      return next.carriedCount > 0 ? { ...prev, updatedAt: now, items: next.items } : prev;
    });
    AudioEngine.playPop(580, 0.06);
    showToast(`Moved ${preview.carriedCount} overdue ${preview.carriedCount === 1 ? "task" : "tasks"} to Today`);
  }, [overdueItems.length, prefs.activeWorkspaceId, setSnapshot, snapshotRef, showToast]);

  const applyItemUpdateWithWip = useItemUpdate({
    prefs, snapshotRef, activeFocusRef, setActiveFocus, setSnapshot, showToast
  });
  const startFocusRef = useRef<(itemOrId: string | TesseraItem) => Promise<void>>(async () => {});
  const requestStartFocus = useCallback((item: TesseraItem) => {
    void startFocusRef.current(item);
  }, []);
  const { allocateNextKeyNum, buildItemObject, commitNewItem } = useItemCreation({
    snapshot, prefs, activeFocusRef, setPrefs, setActiveFocus, setSnapshot, deviceId: syncState.deviceId, onRequestStartFocus: requestStartFocus
  });
  const { openItemInZen, openNewDraftInZen, handleSaveZenDraft, duplicateDraftInZen, recoverDeletedDraft } = useZenDraftActions({
    snapshot, snapshotRef, prefs, activeFocusRef, zenDirtyRef, setActiveFocus, setPrefs, setSnapshot,
    setZenTarget, askDialog, showToast, allocateNextKeyNum, buildItemObject, deviceId: syncState.deviceId, onRequestStartFocus: requestStartFocus
  });

  const {
    handleStartFocus,
    handleHoldOrBlockFocus,
    handleCompleteFocus,
    handleExtendFocus,
    handleQuickExtendFocus,
    handleContinueOvertime,
    handleLogAndHoldFocus,
    handleLogAndSwitchFocus,
    handleStopFocus,
    handleCreateTether,
    handleEditTether,
    handleDeleteTether
  } = useFocusActions({
    snapshot,
    snapshotRef,
    activeFocusRef,
    setActiveFocus,
    setSnapshot,
    askDialog,
    applyItemUpdateWithWip,
    showToast,
    toneSettings,
    singleWipMode: prefs.singleWipMode !== false,
    deviceId: syncState.deviceId,
    onFocusFinished: offerBreak
  });
  startFocusRef.current = handleStartFocus;

  const driveConnectedRef = useRef(driveMeta.connected);
  driveConnectedRef.current = driveMeta.connected;
  const drivePolicyRef = useRef(driveMeta.conflictPolicy ?? "auto");
  drivePolicyRef.current = driveMeta.conflictPolicy ?? "auto";
  const isOnlineRef = useRef(isOnline);
  isOnlineRef.current = isOnline;

  const [lastSyncError, setLastSyncError] = useState<string | null>(null);
  const [initialCloudSyncSettled, setInitialCloudSyncSettled] = useState(false);
  const initialCloudPullStartedRef = useRef(false);
  const { runDriveSync, handleSyncNow } = useDriveSync({
    localOAuthConfiguredRef,
    snapshotRef,
    syncStateRef,
    activeFocusRef,
    activeFocusUpdatedAtRef,
    oauthTokenRef,
    lastSeenFocusSigRef,
    driveConnectedRef,
    drivePolicyRef,
    isOnlineRef,
    syncInFlightRef,
    pendingResyncRef,
    retryTimerRef,
    backoffAttemptRef,
    lastPullAtRef,
    setSyncing,
    setSyncError,
    setLastSyncError,
    setSyncState,
    setPrefs,
    setRawSnapshot,
    setSnapshot,
    setActiveFocus,
    setDriveMeta,
    setPendingConflicts,
    setSyncOpen,
    allocateNextKeyNum,
    toneSettings,
    showToast,
    onRemoteFocusCompleted: setRemoteCompletionNotice
  });

  useEffect(() => {
    if (!storageHydrated || !oauthStatusReady) return;
    const shouldPullFirst = driveMeta.connected && isOnline && atlasBus.isAutoSyncEnabled();
    if (!shouldPullFirst) {
      setInitialCloudSyncSettled(true);
      return;
    }
    if (initialCloudPullStartedRef.current) return;
    initialCloudPullStartedRef.current = true;
    void runDriveSync({ silent: true, uploadIfClean: syncStateRef.current.localSeq > syncStateRef.current.lastSyncedSeq })
      .finally(() => setInitialCloudSyncSettled(true));
  }, [driveMeta.connected, isOnline, oauthStatusReady, runDriveSync, storageHydrated]);

  const hasLiveFocusOrWip = Boolean(activeFocus) || workspaceItems.some((it) => !it.deletedAt && it.status === "inprogress");
  useDriveSyncEffects({
    storageHydrated, pendingSync, syncState, driveConnected: driveMeta.connected, hasActiveFocus: hasLiveFocusOrWip,
    hasPendingDeviceAuth: Boolean(pendingDeviceAuth),
    hasPendingConflicts: pendingConflicts.length > 0, isOnline, setIsOnline,
    setActiveFocus, driveConnectedRef, syncStateRef, backoffAttemptRef, lastPullAtRef,
    retryTimerRef, runDriveSync
  });

  const pollDeviceOnceRef = useDeviceCodePolling({
    pendingDeviceAuth, setPendingDeviceAuth, setSyncOpen, oauthTokenRef,
    driveConnectedRef, setDriveMeta, runDriveSync, showToast
  });

  const activeFocusItem = useFocusPlatform(snapshot, activeFocus, setActiveFocus, setSnapshot, toneSettings, showToast, storageHydrated, syncState.deviceId);
  useEffect(() => {
    updateDocumentFocusTitle(activeFocus, activeFocusItem, activeBreak);
  }, [activeFocus, activeFocusItem, activeBreak]);
  const hasFloatingFocusBar = Boolean((activeFocus && activeFocusItem) || activeBreak || breakPrompt);
  const {
    androidUi,
    moreSheetOpen,
    setMoreSheetOpen,
    focusSheetOpen,
    setFocusSheetOpen
  } = useAndroidUi(hasFloatingFocusBar, Boolean(zenTarget), isActive);

  useAndroidBackHandler({
    dialogConfig, closeDialog, previewAttachment, setPreviewAttachment, pendingConflicts,
    setPendingConflicts, boardWizardOpen, setBoardWizardOpen, tonesOpen, setTonesOpen,
    syncOpen, setSyncOpen, cmdOpen, setCmdOpen,
    focusSheetOpen, setFocusSheetOpen,
    focusCompleteOpen: Boolean(focusCompleteOpen && activeFocusItem),
    onDismissFocusComplete: handleDismissFocusComplete,
    moreSheetOpen, setMoreSheetOpen,
    zenTarget, attemptCloseZen,
    activeView: prefs.view,
    onReturnToTodos: () => setPrefs((p) => ({ ...p, view: "tasks", tasksMode: "todos" }))
  });

  useAtlasNavigation(prefs, setPrefs);

  useEffect(() => {
    return atlasBus.on("open-command-palette", (detail) => {
      if (!detail?.mode || detail.mode === "action") {
        setCmdOpen((v) => !v);
      }
    });
  }, [setCmdOpen]);

  const nativeFocusHandlersRef = useRef({
    activeFocusItem,
    handleCompleteFocus,
    handleContinueOvertime,
    handleStartFocus,
    stopAllAlarms,
    deviceId: syncState.deviceId
  });
  nativeFocusHandlersRef.current = {
    activeFocusItem,
    handleCompleteFocus,
    handleContinueOvertime,
    handleStartFocus,
    stopAllAlarms,
    deviceId: syncState.deviceId
  };

  const drainPendingNativeActions = useCallback(() => {
    if (!storageHydrated) return;
    const pendingActions = consumePendingAndroidFocusActions();
    if (pendingActions.length === 0) return;
    const h = nativeFocusHandlersRef.current;
    h.stopAllAlarms();
    let shouldComplete = false;
    setActiveFocus((cur) => {
      const res = replayPendingNativeFocusActions(cur, pendingActions, h.deviceId);
      if (res.completeRequested) shouldComplete = true;
      if (res.next && res.next !== cur) activeFocusRef.current = res.next;
      return res.next;
    });
    if (shouldComplete) {
      window.setTimeout(() => nativeFocusHandlersRef.current.handleCompleteFocus(), 0);
    }
  }, [activeFocusRef, setActiveFocus, storageHydrated]);
  drainPendingNativeActionsRef.current = drainPendingNativeActions;

  useLayoutEffect(() => {
    if (!storageHydrated) return;
    drainPendingNativeActions();
  }, [storageHydrated, drainPendingNativeActions]);

  useEffect(() => {
    const onNotifTap = () => {
      setDismissedCompletionKey(null);
    };
    window.addEventListener("tessera:notification-tapped", onNotifTap);
    const win = window as unknown as {
      __tesseraOnNativeFocusAction?: (action: string) => void;
      __tesseraCheckPendingFocusActions?: () => void;
    };
    const dispatchNativeAction = (action: string) => {
      const h = nativeFocusHandlersRef.current;
      h.stopAllAlarms();
      if (action === "toggle_pause") {
        if (h.activeFocusItem) void h.handleStartFocus(h.activeFocusItem);
      } else if (action === "continue_ot") {
        const cur = activeFocusRef.current;
        if (cur && cur.running) {
          setActiveFocus((prev) => (prev ? { ...enterOvertime(prev, Date.now()), deviceId: h.deviceId } : prev));
        } else {
          h.handleContinueOvertime();
        }
      } else if (action === "complete") {
        h.handleCompleteFocus();
      }
    };
    win.__tesseraOnNativeFocusAction = dispatchNativeAction;
    win.__tesseraCheckPendingFocusActions = drainPendingNativeActions;
    return () => {
      window.removeEventListener("tessera:notification-tapped", onNotifTap);
      if (win.__tesseraOnNativeFocusAction) delete win.__tesseraOnNativeFocusAction;
      if (win.__tesseraCheckPendingFocusActions) delete win.__tesseraCheckPendingFocusActions;
    };
  }, [activeFocusRef, drainPendingNativeActions, setActiveFocus]);

  const dayKey = useLocalDayKey();
  const lastAutoCarrySigRef = useRef<string>("");
  useEffect(() => {
    if (!storageHydrated || !initialCloudSyncSettled || prefs.autoCarryForwardTodos === false) return;
    const sig = `${dayKey}:${snapshot.items.length}:${snapshot.updatedAt}`;
    if (lastAutoCarrySigRef.current === sig) return;
    lastAutoCarrySigRef.current = sig;
    const now = Date.now();
    const preview = rollOverOverdueItems(snapshot.items, dayKey, now);
    if (preview.carriedCount === 0) return;
    setSnapshot((prev) => {
      const next = rollOverOverdueItems(prev.items, dayKey, now);
      return next.carriedCount > 0 ? { ...prev, updatedAt: now, items: next.items } : prev;
    });
    showToast(`Carried forward ${preview.carriedCount} unfinished ${preview.carriedCount === 1 ? "task" : "tasks"} to Today`);
  }, [storageHydrated, initialCloudSyncSettled, dayKey, prefs.autoCarryForwardTodos, snapshot.items, snapshot.updatedAt, setSnapshot, showToast]);

  const upNextTodayItems = useMemo(() => {
    if (!activeFocusItem) return [];
    const todayIso = dayKey;
    const prioRank: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
    const candidates = workspaceItems.filter(
      (it) => !it.deletedAt && it.id !== activeFocusItem.id && it.status !== "done"
    );
    const todayCandidates = candidates.filter((it) => it.dueDate === todayIso);
    const pool = todayCandidates.length > 0 ? todayCandidates : candidates;
    return [...pool]
      .sort((a, b) => (prioRank[a.priority] ?? 2) - (prioRank[b.priority] ?? 2) || b.updatedAt - a.updatedAt)
      .slice(0, 3);
  }, [activeFocusItem, workspaceItems, dayKey]);

  // Sync live Zen target item when snapshot updates externally
  const liveZenItem = useMemo(() => {
    if (!zenTarget) return null;
    if (zenTarget.isNew) return zenTarget.item;
    return snapshot.items.find((i) => i.id === zenTarget.item.id && !i.deletedAt) ?? null;
  }, [zenTarget, snapshot.items]);

  const boardTabs = snapshot.boardTabs ?? createBlankSnapshot().boardTabs!;
  const deskTabs = snapshot.deskTabs ?? createBlankSnapshot().deskTabs!;
  const activeBoardColRef = useRef<string | null>(null);
  const pendingNextStartTimerRef = useRef<number | null>(null);
  const clearPendingNextStart = () => {
    if (pendingNextStartTimerRef.current !== null) {
      window.clearTimeout(pendingNextStartTimerRef.current);
      pendingNextStartTimerRef.current = null;
    }
  };
  useEffect(() => () => clearPendingNextStart(), []);
  useEffect(() => {
    if (activeFocus || activeBreak) clearPendingNextStart();
  }, [activeFocus, activeBreak]);
  const activeConflict = pendingConflicts[0] ?? null;

  useEffect(() => {
    if (pendingConflicts.length === 0) {
      atlasBus.clearConflictSyncLogs("action");
    }
  }, [pendingConflicts.length]);

  const resetTesseraBlank = useWorkspaceReset({
    snapshot,
    syncState,
    setSnapshot,
    setSyncState,
    setPendingConflicts,
    activeFocusUpdatedAtRef,
    zenDirtyRef,
    setActiveFocus,
    setZenTarget,
    setPrefs
  });
  const restoreTesseraSnapshot = useSnapshotRestore({
    snapshotRef,
    syncStateRef,
    setSnapshot,
    setSyncState,
    setPendingConflicts,
    activeFocusUpdatedAtRef,
    setActiveFocus,
    setZenTarget,
    setPrefs,
    allocateNextKeyNum
  });
  useAtlasBridge({
    snapshot,
    snapshotRef,
    activeFocus,
    zenTarget,
    driveMeta,
    syncing,
    syncError,
    lastSyncError,
    conflictCount: pendingConflicts.length,
    driveConnectedRef,
    oauthTokenRef,
    setDriveMeta,
    setLocalOAuthConfigured,
    setPreviewAttachment,
    setPrefs,
    resetTesseraBlank,
    restoreTesseraSnapshot,
    runDriveSync,
    commitNewItem,
    openItemInZen,
    showToast
  });

  return (
    <div ref={appRootRef} className={`app-root ${androidUi ? "is-android-ui" : ""} ${prefs.controlsHidden ? "has-hidden-controls" : ""} ${hasFloatingFocusBar ? "has-active-focus" : ""} ${zenTarget ? "has-zen-editor" : ""}`}>
      <AppChrome
        prefs={prefs}
        setPrefs={setPrefs}
        androidUi={androidUi}
        workspaces={snapshot.workspaces}
        items={snapshot.items}
        filteredCount={filteredItems.length}
        totalInWorkspace={workspaceItems.length}
        isOnline={isOnline}
        pendingSync={pendingSync}
        driveConnected={driveMeta.connected}
        syncing={syncing}
        syncError={syncError}
        setCmdOpen={setCmdOpen}
        setSyncOpen={setSyncOpen}
        showToast={showToast}
        askDialog={askDialog}
        setSnapshot={setSnapshot}
      />

      <AppStage {...{
        prefs, setPrefs, snapshot, filteredItems, overdueItems, workspaceClusters, boardTabs, activeFocus,
        androidUi, focusSheetOpen, setFocusSheetOpen,
        askDialog, commitNewItem, showToast, openNewDraftInZen, applyItemUpdateWithWip,
        openItemInZen, handleStartFocus, handleRollOverOverdue, setSnapshot, workspaceItems, deskTabs, zenTarget,
        handleCreateTether, handleEditTether, handleDeleteTether, workspaceSessions, boardWizardPreset,
        setBoardWizardPreset, boardWizardOpen, setBoardWizardOpen, toneSettings,
        ambientPlaying, setAmbientPlaying, setSyncOpen, snapshotRef, syncStateRef,
        setSyncState, setPendingConflicts, activeFocusUpdatedAtRef, setActiveFocus,
        setZenTarget, allocateNextKeyNum, item: liveZenItem, saveSignal,
        zenDirtyRef, activeFocusRef, setPreviewAttachment, handleSaveZenDraft,
        attemptCloseZen, duplicateDraftInZen, recoverDeletedDraft,
        activeFocusItem, handleHoldOrBlockFocus, handleCompleteFocus, handleContinueOvertime, handleExtendFocus,
        handleStopFocus,
        activeBreak, breakPrompt, onStartBreak: startBreak, onToggleBreak: toggleBreak,
        onExtendBreak: extendBreak, onDismissBreak: dismissBreak, onDismissBreakPrompt: dismissBreakPrompt,
        onStopAlarm: stopAllAlarms,
        onOpenFocusComplete: () => setDismissedCompletionKey(null),
        onActiveAndroidColChange: (colKey: string | null) => {
          activeBoardColRef.current = colKey;
        }
      }} />

      {androidUi && !zenTarget && (
        <>
          <AndroidFab
            visible={prefs.view === "tasks"}
            label={prefs.view === "tasks" && (prefs.tasksMode ?? "todos") === "board" ? "New Card" : "New Note"}
            onClick={() => {
              if (prefs.view === "tasks" && (prefs.tasksMode ?? "todos") === "board") {
                const visibleTabs = boardTabs.filter((t) => !t.deletedAt);
                const activeTab = visibleTabs.find((t) => t.id === (prefs.activeBoardTabId ?? visibleTabs[0]?.id)) ?? visibleTabs[0];
                const colKey = activeTab?.columns.some((c) => c.key === activeBoardColRef.current)
                  ? activeBoardColRef.current
                  : activeTab?.columns[0]?.key;
                if (activeTab?.field === "vitality") {
                  void openNewDraftInZen({ status: "todo", vitality: (colKey || "spark") as VitalityState });
                  return;
                }
                if (colKey) {
                  void openNewDraftInZen({ status: colKey as TaskStatus, vitality: "spark" });
                  return;
                }
              }
              void openNewDraftInZen({ status: "todo", vitality: "spark" });
            }}
          />
          <AndroidBottomNav
            prefs={prefs}
            setPrefs={setPrefs}
            moreSheetOpen={moreSheetOpen}
            setMoreSheetOpen={setMoreSheetOpen}
            setSyncOpen={setSyncOpen}
          />
        </>
      )}

      <SyncOverlays
        syncOpen={syncOpen}
        setSyncOpen={setSyncOpen}
        driveMeta={driveMeta}
        setDriveMeta={setDriveMeta}
        snapshot={snapshot}
        syncing={syncing}
        localOAuthConfigured={localOAuthConfigured}
        setLocalOAuthConfigured={setLocalOAuthConfigured}
        devicePrompt={devicePrompt}
        oauthTokenRef={oauthTokenRef}
        setPendingDeviceAuth={setPendingDeviceAuth}
        pollDeviceOnceRef={pollDeviceOnceRef}
        setPendingConflicts={setPendingConflicts}
        handleSyncNow={handleSyncNow}
        showToast={showToast}
      />

      <ConflictOverlay
        activeConflict={activeConflict}
        androidUi={androidUi}
        setPendingConflicts={setPendingConflicts}
        setSnapshot={setSnapshot}
        setSyncState={setSyncState}
        commitNewItem={commitNewItem}
        showToast={showToast}
      />

      <ToneSettingsModal
        open={tonesOpen}
        settings={toneSettings}
        onClose={() => setTonesOpen(false)}
        onUpdate={(next) => setPrefs((p) => ({ ...p, toneSettings: next }))}
        onPreview={(next) => AudioEngine.playCompletionTone(next)}
        onShowToast={showToast}
      />

      <AttachmentPreviewModal attachment={previewAttachment} onClose={() => setPreviewAttachment(null)} />

      <FocusCompleteModal
        open={Boolean(focusCompleteOpen && activeFocusItem)}
        androidUi={androidUi}
        activeFocus={activeFocus}
        item={activeFocusItem}
        upNextItems={upNextTodayItems}
        autoStartNextTask={prefs.autoStartNextTask === true}
        onToggleAutoStartNextTask={(next) => setPrefs((p) => ({ ...p, autoStartNextTask: next }))}
        alarmRinging={alarmState.ringing}
        alarmRemainingSec={alarmState.remainingSec}
        onStopAlarm={stopAllAlarms}
        onCompleteTask={() => {
          clearPendingNextStart();
          const nextTask = upNextTodayItems[0];
          if (prefs.autoStartNextTask === true && nextTask) {
            const delaySec = Math.max(3, prefs.autoStartNextDelaySec ?? 10);
            handleCompleteFocus();
            showToast(`Next: "${nextTask.title}" starting in ${delaySec}s`, {
              actionLabel: "Cancel",
              onAction: () => {
                clearPendingNextStart();
                showToast("Auto-start cancelled");
              }
            });
            pendingNextStartTimerRef.current = window.setTimeout(() => {
              pendingNextStartTimerRef.current = null;
              const fresh = snapshotRef.current.items.find((it) => it.id === nextTask.id);
              if (!fresh || fresh.deletedAt || fresh.status === "done") return;
              void handleStartFocus(fresh.id);
            }, delaySec * 1000);
          } else {
            handleCompleteFocus();
          }
        }}
        onQuickExtend={handleQuickExtendFocus}
        onContinueOvertime={handleContinueOvertime}
        onLogAndHold={handleLogAndHoldFocus}
        onSwitchToTask={handleLogAndSwitchFocus}
        onDismiss={handleDismissFocusComplete}
      />

      <NewBoardWizardModal
        open={boardWizardOpen}
        workspaces={snapshot.workspaces}
        items={snapshot.items}
        preset={boardWizardPreset}
        onClose={() => setBoardWizardOpen(false)}
        onCreate={({ title, workspaceId, mode, taskId, taskKey, newTaskPriority, newTaskMinutes, keepOpen }) => {
          let resolvedTaskId = taskId;
          let resolvedTaskKey = taskKey;
          if (mode === "new_task") {
            const created = commitNewItem({
              title,
              workspaceId,
              priority: newTaskPriority,
              estimatedMin: newTaskMinutes,
              tags: ["whiteboard"]
            });
            resolvedTaskId = created.id;
            resolvedTaskKey = created.key;
          }
          const now = Date.now();
          const newBoardId = createLocalId("wb");
          setSnapshot((prev) => ({
            ...prev,
            updatedAt: now,
            whiteboards: [
              ...prev.whiteboards,
              {
                id: newBoardId,
                workspaceId,
                taskId: resolvedTaskId,
                taskKey: resolvedTaskKey,
                name: title,
                sceneJson: JSON.stringify({ elements: [], appState: { viewBackgroundColor: "#ffffff" }, files: {} }),
                updatedAt: now
              }
            ]
          }));
          setPrefs((p) => ({
            ...p,
            activeWhiteboardId: newBoardId,
            view: "whiteboard",
            wbCollapsedFolders: { ...(p.wbCollapsedFolders ?? {}), [workspaceId]: false }
          }));
          if (!keepOpen) {
            setBoardWizardOpen(false);
          }
          showToast(resolvedTaskKey ? `Linked board to ${resolvedTaskKey}` : `Created standalone board "${title}"`);
        }}
      />

      <CommandPaletteModal
        open={cmdOpen}
        items={snapshot.items}
        expandedPlanning={Boolean(prefs.expandedPlanning)}
        onClose={() => setCmdOpen(false)}
        onSelectItem={(item) => void openItemInZen(item.id)}
        onCreateDraft={() => void openNewDraftInZen({ status: "todo", vitality: "spark" })}
        onSetView={(view, tasksMode) =>
          setPrefs((p) => ({ ...p, view, ...(tasksMode ? { tasksMode } : {}) }))
        }
        onToggleControls={() => setPrefs((p) => ({ ...p, controlsHidden: !p.controlsHidden }))}
        onOpenSync={() => atlasBus.emit("open-sync")}
        onOpenTones={() => setTonesOpen(true)}
        onOpenGlobalSettings={() => atlasBus.emit("open-global-settings")}
      />

      <AppDialogModal config={dialogConfig} androidUi={androidUi} onClose={() => closeDialog(null)} onConfirm={(r) => closeDialog(r)} />

      {remoteCompletionNotice && (
        <div
          className={`toast-pill is-remote-completion ${toast ? "is-stacked" : ""}`}
          role="status"
          aria-live="polite"
          style={{
            borderRadius: 14,
            padding: "10px 14px",
            maxWidth: "min(380px, calc(100vw - 28px))",
            flexWrap: "wrap"
          }}
        >
          <span style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
            <strong style={{ fontSize: "var(--text-meta)", color: "var(--crystal)" }}>
              Focus completed on synced device
            </strong>
            <span style={{ fontSize: "var(--text-micro)", color: "var(--text-secondary)" }}>
              {remoteCompletionNotice.itemKey} · {remoteCompletionNotice.itemTitle} ({remoteCompletionNotice.elapsedMin}m)
            </span>
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <button
              type="button"
              className="toast-undo-btn"
              onClick={() => {
                const targetId = remoteCompletionNotice.itemId;
                setRemoteCompletionNotice(null);
                void openItemInZen(targetId);
              }}
            >
              Open
            </button>
            <button
              type="button"
              className="pill-btn"
              style={{ padding: "4px 10px", fontSize: "var(--text-micro)" }}
              onClick={() => setRemoteCompletionNotice(null)}
            >
              Dismiss
            </button>
          </span>
        </div>
      )}

      {toast && (
        <div className="toast-pill" role="status" aria-live="polite">
          <span>{toast.message}</span>
          {toast.actionLabel && toast.onAction && (
            <button
              type="button"
              className="toast-undo-btn"
              onClick={() => {
                toast.onAction?.();
                dismissToast();
              }}
            >
              {toast.actionLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
