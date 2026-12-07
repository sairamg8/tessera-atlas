import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createBlankSnapshot, toLocalIsoDate, type TaskStatus, type TesseraItem, type VitalityState } from "@tessera/core";
import { AudioEngine } from "./services/audio";
import { createLocalId } from "./services/createLocalId";
import { fetchLocalOAuthStatus, refreshLocalOAuthTokenWithStatus } from "./services/storage";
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
import { useAppShortcuts } from "./hooks/useAppShortcuts";
import { useDriveSync } from "./hooks/useDriveSync";
import { useDriveSyncEffects } from "./hooks/useDriveSyncEffects";
import { useDeviceCodePolling } from "./hooks/useDeviceCodePolling";
import { useFocusPlatform } from "./hooks/useFocusPlatform";
import { useAndroidBackHandler } from "./hooks/useAndroidBackHandler";
import { useAndroidUi } from "./hooks/useAndroidUi";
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
  const { alarmState, stopAllAlarms } = useFocusTicker(
    activeFocus,
    setActiveFocus,
    toneSettings,
    showToast,
    activeFocusRef
  );

  const [dismissedCompletionKey, setDismissedCompletionKey] = useState<string | null>(null);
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

  const focusCompleteOpen = Boolean(completionKey && dismissedCompletionKey !== completionKey);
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
    const targetIds = new Set(overdueItems.map((it) => it.id));
    setSnapshot((prev) => ({
      ...prev,
      updatedAt: now,
      items: prev.items.map((it) =>
        targetIds.has(it.id) ? { ...it, dueDate: todayIso, updatedAt: now } : it
      )
    }));
    AudioEngine.playPop(580, 0.06);
    showToast(`Moved ${targetIds.size} overdue ${targetIds.size === 1 ? "task" : "tasks"} to Today`);
  }, [overdueItems, setSnapshot, showToast]);

  const applyItemUpdateWithWip = useItemUpdate({
    prefs, snapshotRef, activeFocusRef, setActiveFocus, setSnapshot, showToast
  });
  const startFocusRef = useRef<(itemOrId: string | TesseraItem) => Promise<void>>(async () => {});
  const requestStartFocus = useCallback((item: TesseraItem) => {
    void startFocusRef.current(item);
  }, []);
  const { allocateNextKeyNum, buildItemObject, commitNewItem } = useItemCreation({
    snapshot, prefs, activeFocusRef, setPrefs, setActiveFocus, setSnapshot, onRequestStartFocus: requestStartFocus
  });
  const { openItemInZen, openNewDraftInZen, handleSaveZenDraft, duplicateDraftInZen, recoverDeletedDraft } = useZenDraftActions({
    snapshot, snapshotRef, prefs, activeFocusRef, zenDirtyRef, setActiveFocus, setPrefs, setSnapshot,
    setZenTarget, askDialog, showToast, allocateNextKeyNum, buildItemObject, onRequestStartFocus: requestStartFocus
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
    onFocusFinished: offerBreak
  });
  startFocusRef.current = handleStartFocus;

  const driveConnectedRef = useRef(driveMeta.connected);
  driveConnectedRef.current = driveMeta.connected;
  const drivePolicyRef = useRef(driveMeta.conflictPolicy ?? "auto");
  drivePolicyRef.current = driveMeta.conflictPolicy ?? "auto";
  const isOnlineRef = useRef(isOnline);
  isOnlineRef.current = isOnline;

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
    showToast
  });

  useEffect(() => {
    if (initialCloudPullStartedRef.current || !storageHydrated || !oauthStatusReady || !driveMeta.connected || !isOnline) return;
    initialCloudPullStartedRef.current = true;
    void runDriveSync({ silent: true, uploadIfClean: syncStateRef.current.localSeq > syncStateRef.current.lastSyncedSeq });
  }, [driveMeta.connected, isOnline, oauthStatusReady, runDriveSync, storageHydrated]);

  useDriveSyncEffects({
    pendingSync, syncState, driveConnected: driveMeta.connected, hasPendingDeviceAuth: Boolean(pendingDeviceAuth),
    hasPendingConflicts: pendingConflicts.length > 0, isOnline, setIsOnline,
    setActiveFocus, driveConnectedRef, syncStateRef, backoffAttemptRef, lastPullAtRef,
    retryTimerRef, runDriveSync
  });

  const pollDeviceOnceRef = useDeviceCodePolling({
    pendingDeviceAuth, setPendingDeviceAuth, setSyncOpen, oauthTokenRef,
    driveConnectedRef, setDriveMeta, runDriveSync, showToast
  });

  const activeFocusItem = useFocusPlatform(snapshot, activeFocus, setActiveFocus, setSnapshot, toneSettings, showToast, storageHydrated);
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
    zenTarget, attemptCloseZen
  });

  const dayKey = useLocalDayKey();
  const upNextTodayItems = useMemo(() => {
    if (!activeFocusItem) return [];
    const todayIso = toLocalIsoDate(Date.now());
    const prioRank: Record<string, number> = { high: 0, medium: 1, low: 2 };
    const candidates = workspaceItems.filter(
      (it) => !it.deletedAt && it.id !== activeFocusItem.id && it.status !== "done"
    );
    const todayCandidates = candidates.filter((it) => it.dueDate === todayIso);
    const pool = todayCandidates.length > 0 ? todayCandidates : candidates;
    return [...pool]
      .sort((a, b) => (prioRank[a.priority] ?? 1) - (prioRank[b.priority] ?? 1) || b.updatedAt - a.updatedAt)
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
  const activeConflict = pendingConflicts[0] ?? null;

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
  const resetTesseraBlankRef = useRef(resetTesseraBlank);
  resetTesseraBlankRef.current = resetTesseraBlank;

  useEffect(() => {
    const w = window as unknown as {
      __atlasResetTessera?: () => void;
    };
    w.__atlasResetTessera = () => {
      resetTesseraBlankRef.current();
    };
    return () => {
      delete w.__atlasResetTessera;
    };
  }, []);

  // Expose live snapshot, unified sync, attachment preview & handle Atlas cross-app microservice commands
  useEffect(() => {
    const w = window as unknown as {
      __atlasTesseraState?: {
        snapshot: typeof snapshot;
        activeFocusItemId: string | null;
        zenItemId: string | null;
      };
      __atlasTesseraSyncStatus?: {
        connected: boolean;
        syncing: boolean;
        email: string | null;
        lastSyncedAt: number | null;
        lastSummary: string | null;
        itemCount: number;
      };
      __atlasSyncTessera?: () => Promise<{ ok: boolean; message: string }>;
      __atlasPreviewTesseraAttachment?: (att: import("@tessera/core").Attachment) => void;
    };
    w.__atlasTesseraState = {
      snapshot,
      activeFocusItemId: activeFocus?.itemId ?? null,
      zenItemId: zenTarget?.item.id ?? null
    };
    w.__atlasTesseraSyncStatus = {
      connected: driveMeta.connected,
      syncing,
      email: driveMeta.accountEmail ?? null,
      lastSyncedAt: driveMeta.lastSyncedAt ?? null,
      lastSummary: driveMeta.lastSummary ?? null,
      itemCount: snapshot.items.filter((i) => !i.deletedAt).length
    };
    w.__atlasPreviewTesseraAttachment = (att) => {
      setPreviewAttachment(att);
    };
    window.dispatchEvent(new CustomEvent("atlas:tessera-state-updated"));
    window.dispatchEvent(new CustomEvent("atlas:sync-status-changed"));
  }, [snapshot, activeFocus?.itemId, zenTarget?.item.id, driveMeta, syncing]);

  const handleSyncNowRef = useRef(handleSyncNow);
  handleSyncNowRef.current = handleSyncNow;

  useEffect(() => {
    const w = window as unknown as {
      __atlasSyncTessera?: () => Promise<{ ok: boolean; message: string }>;
    };
    w.__atlasSyncTessera = async () => {
      try {
        await handleSyncNowRef.current();
        return {
          ok: true,
          message: driveMeta.connected ? "Action synced" : "Action local snapshot checked"
        };
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : "Action sync failed"
        };
      }
    };
    return () => {
      delete w.__atlasSyncTessera;
    };
  }, [driveMeta.connected]);

  useEffect(() => {
    const onOAuthChanged = (ev: Event) => {
      const detail = (ev as CustomEvent<{ source?: string; connected?: boolean; accessToken?: string; email?: string | null }>).detail;
      if (!detail || detail.source === "tessera") return;
      if (detail.connected === false) {
        oauthTokenRef.current = null;
        setDriveMeta((m) => ({ ...m, connected: false, accountEmail: null }));
        return;
      }
      void (async () => {
        try {
          const st = await fetchLocalOAuthStatus();
          setLocalOAuthConfigured(st.configured);
          if (detail.accessToken) {
            oauthTokenRef.current = { accessToken: detail.accessToken, expiresAt: Date.now() + 3500_000 };
            setDriveMeta((m) => ({
              ...m,
              connected: true,
              accountEmail: detail.email ?? st.email ?? m.accountEmail ?? "Google User"
            }));
          } else if (st.hasRefreshToken) {
            const { token } = await refreshLocalOAuthTokenWithStatus();
            if (token) {
              oauthTokenRef.current = { accessToken: token.accessToken, expiresAt: token.expiresAt };
              setDriveMeta((m) => ({ ...m, connected: true, accountEmail: token.email ?? m.accountEmail }));
            }
          }
        } catch {
          // Ignore cross-tab OAuth probe errors
        }
      })();
    };
    window.addEventListener("atlas:oauth-changed", onOAuthChanged);
    return () => window.removeEventListener("atlas:oauth-changed", onOAuthChanged);
  }, [oauthTokenRef, setDriveMeta, setLocalOAuthConfigured]);

  useEffect(() => {
    const onCreateTask = (ev: Event) => {
      const detail = (ev as CustomEvent<{
        title?: string;
        body?: string;
        tags?: string[];
        autoStart?: boolean;
        estimatedMin?: number;
      }>).detail;
      const title = detail?.title?.trim();
      if (!title) return;
      const created = commitNewItem(
        {
          title,
          body: detail?.body ?? "",
          tags: detail?.tags ?? [],
          status: detail?.autoStart ? "inprogress" : "todo",
          priority: "medium",
          estimatedMin: detail?.estimatedMin ?? 25
        },
        { autoStart: Boolean(detail?.autoStart) }
      );
      showToast(detail?.autoStart ? `Created ${created.key} & started Focus` : `Created ${created.key} from Loreweft`);
    };

    const onFocusItem = (ev: Event) => {
      const detail = (ev as CustomEvent<{ itemIdOrKey?: string; whiteboardId?: string }>).detail;
      if (detail?.whiteboardId) {
        setPrefs((p) => ({ ...p, activeWhiteboardId: detail.whiteboardId, view: "whiteboard" }));
        return;
      }
      const targetKey = detail?.itemIdOrKey?.trim();
      if (!targetKey) return;
      const found = snapshotRef.current.items.find(
        (it) => !it.deletedAt && (it.id === targetKey || it.key.toLowerCase() === targetKey.toLowerCase())
      );
      if (found) {
        void openItemInZen(found.id);
      }
    };

    window.addEventListener("atlas:create-tessera-task", onCreateTask);
    window.addEventListener("atlas:focus-tessera-item", onFocusItem);
    return () => {
      window.removeEventListener("atlas:create-tessera-task", onCreateTask);
      window.removeEventListener("atlas:focus-tessera-item", onFocusItem);
    };
  }, [commitNewItem, openItemInZen, setPrefs, showToast, snapshotRef]);

  return (
    <div ref={appRootRef} className={`app-root ${androidUi ? "is-android-ui" : ""} ${prefs.controlsHidden ? "has-hidden-controls" : ""} ${hasFloatingFocusBar ? "has-active-focus" : ""} ${zenTarget ? "has-zen-editor" : ""}`}>
      <AppChrome
        prefs={prefs}
        setPrefs={setPrefs}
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
        activeFocusItem, handleHoldOrBlockFocus, handleCompleteFocus, handleExtendFocus,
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
            visible={prefs.view === "table" || prefs.view === "board"}
            label={prefs.view === "board" ? "New Card" : "New Note"}
            onClick={() => {
              if (prefs.view === "board") {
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
        activeFocus={activeFocus}
        item={activeFocusItem}
        upNextItems={upNextTodayItems}
        alarmRinging={alarmState.ringing}
        alarmRemainingSec={alarmState.remainingSec}
        onStopAlarm={stopAllAlarms}
        onCompleteTask={handleCompleteFocus}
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
        onClose={() => setCmdOpen(false)}
        onSelectItem={(item) => void openItemInZen(item.id)}
        onCreateDraft={() => void openNewDraftInZen({ status: "todo", vitality: "spark" })}
        onSetView={(view) => setPrefs((p) => ({ ...p, view }))}
        onToggleControls={() => setPrefs((p) => ({ ...p, controlsHidden: !p.controlsHidden }))}
        onOpenSync={() => window.dispatchEvent(new CustomEvent("atlas:open-sync"))}
        onOpenTones={() => setTonesOpen(true)}
        onOpenGlobalSettings={() => window.dispatchEvent(new CustomEvent("atlas:open-global-settings"))}
      />

      <AppDialogModal config={dialogConfig} onClose={() => closeDialog(null)} onConfirm={(r) => closeDialog(r)} />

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
