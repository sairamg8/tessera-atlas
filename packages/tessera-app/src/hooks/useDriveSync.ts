import { useCallback, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { atlasBus, type AtlasSyncResult } from "@atlas/shared";
import type { ActiveFocusState, AppPreferences, DriveSyncMeta, PersistedSyncState, SyncConflict, TesseraItem, TesseraSnapshot, ToneSettings } from "@tessera/core";
import { ALL_WORKSPACES_ID, computeActiveElapsedMs, finalizeFocusSession, isFocusStateEquivalent, isSnapshotEquivalent, mergeSnapshots3Way, tickActiveFocus } from "@tessera/core";
import { fetchLocalOAuthStatus, refreshLocalOAuthTokenWithStatus, saveActiveFocusUpdatedAt, syncWithGoogleDrive } from "../services/storage";
import { AudioEngine } from "../services/audio";
import { buildConflictBaseSnapshot } from "./driveConflictHelpers";

interface DriveSyncDependencies {
  localOAuthConfiguredRef: MutableRefObject<boolean>;
  snapshotRef: MutableRefObject<TesseraSnapshot>;
  syncStateRef: MutableRefObject<PersistedSyncState>;
  activeFocusRef: MutableRefObject<ActiveFocusState | null>;
  activeFocusUpdatedAtRef: MutableRefObject<number>;
  oauthTokenRef: MutableRefObject<{ accessToken: string; expiresAt: number } | null>;
  lastSeenFocusSigRef: MutableRefObject<string>;
  driveConnectedRef: MutableRefObject<boolean>;
  drivePolicyRef: MutableRefObject<NonNullable<DriveSyncMeta["conflictPolicy"]>>;
  isOnlineRef: MutableRefObject<boolean>;
  syncInFlightRef: MutableRefObject<boolean>;
  pendingResyncRef: MutableRefObject<boolean>;
  retryTimerRef: MutableRefObject<number | null>;
  backoffAttemptRef: MutableRefObject<number>;
  lastPullAtRef: MutableRefObject<number>;
  setSyncing: Dispatch<SetStateAction<boolean>>;
  setSyncError: Dispatch<SetStateAction<boolean>>;
  setLastSyncError?: Dispatch<SetStateAction<string | null>>;
  setSyncState: Dispatch<SetStateAction<PersistedSyncState>>;
  setPrefs: Dispatch<SetStateAction<AppPreferences>>;
  setRawSnapshot: Dispatch<SetStateAction<TesseraSnapshot>>;
  setSnapshot: Dispatch<SetStateAction<TesseraSnapshot>>;
  setActiveFocus: Dispatch<SetStateAction<ActiveFocusState | null>>;
  setDriveMeta: Dispatch<SetStateAction<DriveSyncMeta>>;
  setPendingConflicts: Dispatch<SetStateAction<SyncConflict[]>>;
  setSyncOpen: Dispatch<SetStateAction<boolean>>;
  allocateNextKeyNum: (items: TesseraItem[], currentNext: number) => number;
  toneSettings: ToneSettings;
  showToast: (message: string) => void;
  onRemoteFocusCompleted?: (info: { itemId: string; itemKey: string; itemTitle: string; elapsedMin: number }) => void;
}

export function useDriveSync({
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
  onRemoteFocusCompleted
}: DriveSyncDependencies) {
  const runDriveSync = useCallback(
    async ({
      silent = false,
      uploadIfClean = true,
      metadataOnlyCheck = false
    }: { silent?: boolean; uploadIfClean?: boolean; metadataOnlyCheck?: boolean } = {}): Promise<AtlasSyncResult> => {
      if (atlasBus.isOffline()) {
        return { ok: false, status: "error", message: "Offline mode is enabled" };
      }
      if (syncInFlightRef.current) {
        pendingResyncRef.current = true;
        return { ok: true, status: "synced", message: "Sync already in progress" };
      }
      if (silent && (!driveConnectedRef.current || !isOnlineRef.current)) {
        return { ok: false, status: "error", message: "Google Drive is disconnected or device is offline" };
      }

      if (retryTimerRef.current) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }

      syncInFlightRef.current = true;
      setSyncing(true);
      atlasBus.setSyncProgress("action", {
        phase: "Preparing Action sync",
        currentItem: `${snapshotRef.current.items.filter((i) => !i.deletedAt).length} tasks`
      });
      atlasBus.appendSyncLog({
        source: "action",
        level: "info",
        message: `Starting Action sync (${snapshotRef.current.items.filter((i) => !i.deletedAt).length} local tasks, ${snapshotRef.current.sessions.length} focus sessions)`
      });

      const markAuthRevoked = () => {
        oauthTokenRef.current = null;
        driveConnectedRef.current = false;
        setSyncError(true);
        setLastSyncError?.("Google Drive session was revoked or expired");
        setDriveMeta((m) => (m.connected ? { ...m, connected: false, accountEmail: null } : m));
        atlasBus.emit("oauth-changed", { source: "tessera", connected: false });
      };

      const getFreshToken = async (): Promise<string | null> => {
        const current = oauthTokenRef.current;
        let token = current && Date.now() < current.expiresAt ? current.accessToken : null;
        if (!current || Date.now() >= current.expiresAt - 60_000) {
          if (!localOAuthConfiguredRef.current) {
            const st = await fetchLocalOAuthStatus().catch(() => null);
            if (st?.configured || st?.hasRefreshToken) {
              localOAuthConfiguredRef.current = true;
            }
          }
          if (localOAuthConfiguredRef.current) {
            const { token: refreshed, revoked } = await refreshLocalOAuthTokenWithStatus();
            if (refreshed) {
              oauthTokenRef.current = { accessToken: refreshed.accessToken, expiresAt: refreshed.expiresAt };
              if (refreshed.email) {
                setDriveMeta((m) => (m.accountEmail && m.accountEmail !== "Google User" ? m : { ...m, accountEmail: refreshed.email }));
              }
              token = refreshed.accessToken;
            } else if (revoked) {
              markAuthRevoked();
              throw new Error("Google Drive session was revoked or expired — please sign in again in Drive Sync");
            }
          }
        }
        return token;
      };

      let finalResult: AtlasSyncResult = { ok: true, status: "synced", message: "Synced" };

      try {
        do {
          pendingResyncRef.current = false;
          const policy = drivePolicyRef.current;
          const token = await getFreshToken();
          if (driveConnectedRef.current && !token) {
            throw new Error(
              silent
                ? "Google Drive authorization is unavailable; retrying sync"
                : "Google Drive authorization expired — please sign in again in Drive Sync"
            );
          }

          let resolved = false;
          let hadConflicts = false;
          for (let attempt = 0; attempt < 3; attempt++) {
            const capturedSeq = syncStateRef.current.localSeq;
            const capturedSyncState = syncStateRef.current;
            const capturedBase = capturedSyncState.baseSnapshot;
            const localPayload: TesseraSnapshot = {
              ...snapshotRef.current,
              activeFocus: activeFocusRef.current,
              activeFocusUpdatedAt: activeFocusUpdatedAtRef.current || undefined
            };

            const res = await syncWithGoogleDrive({
              local: localPayload,
              syncState: capturedSyncState,
              accessToken: token,
              refreshToken: async () => {
                const { token: refreshed, revoked } = await refreshLocalOAuthTokenWithStatus(true);
                if (revoked) {
                  markAuthRevoked();
                  return null;
                }
                if (!refreshed) return null;
                oauthTokenRef.current = { accessToken: refreshed.accessToken, expiresAt: refreshed.expiresAt };
                return refreshed.accessToken;
              },
              policy,
              uploadIfClean: uploadIfClean || syncStateRef.current.localSeq > syncStateRef.current.lastSyncedSeq,
              metadataOnlyCheck,
              onProgress: (ev) => {
                atlasBus.setSyncProgress("action", {
                  phase: ev.phase,
                  currentItem: ev.currentItem ?? null,
                  processed: ev.processed,
                  total: ev.total
                });
                if (ev.message) {
                  atlasBus.appendSyncLog({
                    source: "action",
                    level: ev.level ?? "info",
                    message: ev.message,
                    detail: ev.detail
                  });
                }
              }
            });

            lastPullAtRef.current = Date.now();

            if (res.status === "retry_conflict") {
              const retrySyncState: PersistedSyncState = {
                ...syncStateRef.current,
                lastSyncedFileId: res.remoteFileId ?? syncStateRef.current.lastSyncedFileId,
                lastSyncedRevId: res.remoteRevId ?? syncStateRef.current.lastSyncedRevId
              };
              syncStateRef.current = retrySyncState;
              setSyncState(retrySyncState);
              continue;
            }

            if (res.status === "local_preview") {
              setSyncError(false);
              setLastSyncError?.(null);
              if (!silent) {
                AudioEngine.playCompletionTone(toneSettings);
                showToast(`Local LWW snapshot validated (${res.merged.items.length} items · sign in to sync with Google Drive)`);
              }
              finalResult = {
                ok: true,
                status: "local_preview",
                message: `Local snapshot validated (${res.merged.items.length} items)`
              };
              resolved = true;
              break;
            }

            const reconcilePrefsFromMerged = (merged: TesseraSnapshot) => {
              setPrefs((p) => {
                const nextKey = allocateNextKeyNum(merged.items, p.nextKeyNum);
                const aliveWorkspaces = merged.workspaces.filter((w) => !w.deletedAt);
                const aliveClusters = (merged.clusters ?? []).filter((c) => !c.deletedAt);
                const aliveBoardTabs = (merged.boardTabs ?? []).filter((t) => !t.deletedAt);
                const aliveDeskTabs = (merged.deskTabs ?? []).filter((t) => !t.deletedAt);
                const aliveBoards = (merged.whiteboards ?? []).filter((b) => !b.deletedAt);
                const nextWorkspaceId = p.activeWorkspaceId === ALL_WORKSPACES_ID || aliveWorkspaces.some((w) => w.id === p.activeWorkspaceId)
                  ? p.activeWorkspaceId : ALL_WORKSPACES_ID;
                const nextBoardTabId =
                  p.activeBoardTabId === "workflow" || aliveBoardTabs.some((t) => t.id === p.activeBoardTabId)
                    ? p.activeBoardTabId
                    : (aliveBoardTabs[0]?.id ?? "workflow");
                const nextDeskTabId =
                  p.activeDeskTabId === "desk_all" || aliveDeskTabs.some((t) => t.id === p.activeDeskTabId)
                    ? p.activeDeskTabId
                    : (aliveDeskTabs[0]?.id ?? "desk_all");
                const nextWbId =
                  p.activeWhiteboardId && aliveBoards.some((b) => b.id === p.activeWhiteboardId)
                    ? p.activeWhiteboardId
                    : (aliveBoards[0]?.id ?? null);
                const nextDeskTab = aliveDeskTabs.find((t) => t.id === nextDeskTabId);
                const deskTabWasRemoved = nextDeskTabId !== p.activeDeskTabId;
                const nextClusterFilter = deskTabWasRemoved ? (nextDeskTab?.clusterId ?? "all")
                  : p.clusterFilter === "all" || aliveClusters.some((c) => c.id === p.clusterFilter) ? p.clusterFilter : "all";
                if (
                  nextKey === p.nextKeyNum &&
                  nextWorkspaceId === p.activeWorkspaceId && nextClusterFilter === p.clusterFilter &&
                  nextBoardTabId === p.activeBoardTabId &&
                  nextDeskTabId === p.activeDeskTabId &&
                  nextWbId === p.activeWhiteboardId
                ) {
                  return p;
                }
                return {
                  ...p,
                  nextKeyNum: nextKey,
                  activeWorkspaceId: nextWorkspaceId,
                  clusterFilter: nextClusterFilter,
                  activeBoardTabId: nextBoardTabId,
                  activeDeskTabId: nextDeskTabId,
                  activeWhiteboardId: nextWbId
                };
              });
            };

            const applyFocusAndMergedSnapshot = (merged: TesseraSnapshot): boolean => {
              let mergedSnapshot = merged;
              let finalizedLocallyDeletedFocus = false;
              const rawRemoteFocus = merged.activeFocus ?? null;
              const remoteItem = rawRemoteFocus
                ? merged.items.find((i) => i.id === rawRemoteFocus.itemId && !i.deletedAt)
                : undefined;
              const remoteItemAlive = Boolean(
                remoteItem &&
                rawRemoteFocus &&
                !(
                  remoteItem.status === "done" &&
                  remoteItem.updatedAt > Math.max(rawRemoteFocus.startedAt || 0, rawRemoteFocus.lastResumedAt ?? 0)
                )
              );
              const normalizedFocus = (remoteItemAlive ? rawRemoteFocus : null)?.running
                ? tickActiveFocus(rawRemoteFocus!, Date.now()).next
                : (remoteItemAlive ? rawRemoteFocus : null);
              const focusChanged = !isFocusStateEquivalent(activeFocusRef.current, normalizedFocus);
              const focusTsNewer = (merged.activeFocusUpdatedAt ?? 0) > activeFocusUpdatedAtRef.current;

              if (focusChanged || focusTsNewer) {
                activeFocusUpdatedAtRef.current = Math.max(activeFocusUpdatedAtRef.current, merged.activeFocusUpdatedAt ?? 0);
                saveActiveFocusUpdatedAt(activeFocusUpdatedAtRef.current);
              }

              if (focusChanged) {
                lastSeenFocusSigRef.current = normalizedFocus
                  ? `${normalizedFocus.itemId}:${normalizedFocus.running}:${normalizedFocus.plannedSec}:${normalizedFocus.interruptions.length}:${Boolean(normalizedFocus.completedSoundPlayed)}`
                  : "none";
                const previousLocalFocus = activeFocusRef.current;
                activeFocusRef.current = normalizedFocus;
                setActiveFocus(normalizedFocus);

                const wasRemoteOwned = Boolean(
                  previousLocalFocus?.deviceId && previousLocalFocus.deviceId !== syncStateRef.current.deviceId
                );
                if (wasRemoteOwned && previousLocalFocus) {
                  const targetItem = merged.items.find((it) => it.id === previousLocalFocus.itemId);
                  const prevSessionIds = new Set(snapshotRef.current.sessions.map((s) => s.id));
                  const newCompletedSession = merged.sessions.find(
                    (s) => !prevSessionIds.has(s.id) && s.itemId === previousLocalFocus.itemId && s.completed && !s.deletedAt
                  );
                  const completedRemotely =
                    (!normalizedFocus && (targetItem?.status === "done" || Boolean(newCompletedSession))) ||
                    Boolean(
                      normalizedFocus &&
                      normalizedFocus.itemId === previousLocalFocus.itemId &&
                      !previousLocalFocus.completedSoundPlayed &&
                      normalizedFocus.completedSoundPlayed &&
                      !normalizedFocus.running &&
                      normalizedFocus.remainingSec === 0
                    );
                  if (completedRemotely) {
                    onRemoteFocusCompleted?.({
                      itemId: previousLocalFocus.itemId,
                      itemKey: targetItem?.key ?? "Task",
                      itemTitle: targetItem?.title ?? "Focus task",
                      elapsedMin:
                        newCompletedSession?.actualMinutes ??
                        Math.max(1, Math.round((normalizedFocus?.plannedSec ?? previousLocalFocus.plannedSec) / 60))
                    });
                  }
                }

                const deletedLocalFocusItem = previousLocalFocus && !wasRemoteOwned
                  ? merged.items.find((item) => item.id === previousLocalFocus.itemId && Boolean(item.deletedAt))
                  : null;
                if (previousLocalFocus && deletedLocalFocusItem && previousLocalFocus.itemId !== normalizedFocus?.itemId) {
                  const alreadyLogged = merged.sessions.some(
                    (s) => !s.deletedAt && s.itemId === previousLocalFocus.itemId && s.startTime === previousLocalFocus.startedAt
                  );
                  if (!alreadyLogged) {
                    const now = Date.now();
                    const elapsedSec = Math.floor(computeActiveElapsedMs(previousLocalFocus, now) / 1000);
                    if (elapsedSec >= 15) {
                      const session = finalizeFocusSession(previousLocalFocus, deletedLocalFocusItem, false, now);
                      mergedSnapshot = {
                        ...merged,
                        updatedAt: now,
                        sessions: [session, ...merged.sessions],
                        items: merged.items.map((item) => item.id === deletedLocalFocusItem.id
                          ? { ...item, loggedMin: item.loggedMin + session.actualMinutes, updatedAt: now } : item)
                      };
                      finalizedLocallyDeletedFocus = true;
                    }
                  }
                }
              }
              if (!isSnapshotEquivalent(snapshotRef.current, mergedSnapshot)) {
                snapshotRef.current = mergedSnapshot;
                setRawSnapshot(mergedSnapshot);
              }
              return finalizedLocallyDeletedFocus;
            };

            if (res.status === "conflicts") {
              setSyncError(false);
              setLastSyncError?.(null);
              let conflictsToPrompt = res.conflicts;
              let mergedToApply = res.merged;
              if (syncStateRef.current.localSeq !== capturedSeq && res.remoteSnapshot) {
                const latestLocalPayload: TesseraSnapshot = {
                  ...snapshotRef.current,
                  activeFocus: activeFocusRef.current,
                  activeFocusUpdatedAt: activeFocusUpdatedAtRef.current || undefined
                };
                const reMerged = mergeSnapshots3Way(capturedBase, latestLocalPayload, res.remoteSnapshot, policy);
                mergedToApply = reMerged.merged;
                conflictsToPrompt = reMerged.conflicts;
                pendingResyncRef.current = conflictsToPrompt.length === 0;
              }
              reconcilePrefsFromMerged(mergedToApply);
              applyFocusAndMergedSnapshot(mergedToApply);
              const nextSyncState: PersistedSyncState = {
                ...syncStateRef.current,
                lastSyncedFileId: res.remoteFileId ?? syncStateRef.current.lastSyncedFileId,
                lastSyncedRevId: res.remoteRevId ?? syncStateRef.current.lastSyncedRevId,
                baseSnapshot: buildConflictBaseSnapshot(capturedBase, res.remoteSnapshot, conflictsToPrompt)
              };
              syncStateRef.current = nextSyncState;
              setSyncState(nextSyncState);
              setSyncOpen(false);
              setPendingConflicts(conflictsToPrompt);
              hadConflicts = true;
              finalResult = {
                ok: false,
                status: "conflicts",
                message: `${conflictsToPrompt.length} Action conflict${conflictsToPrompt.length === 1 ? "" : "s"} require resolution`
              };
              atlasBus.appendSyncLog({
                source: "action",
                level: "warn",
                message: finalResult.message
              });
              resolved = true;
              break;
            }

            // status === "synced"
            backoffAttemptRef.current = 0;
            setSyncError(false);
            setLastSyncError?.(null);

            // Check if user edited locally while fetch was in flight
            if (syncStateRef.current.localSeq !== capturedSeq) {
              const latestLocalPayload: TesseraSnapshot = {
                ...snapshotRef.current,
                activeFocus: activeFocusRef.current,
                activeFocusUpdatedAt: activeFocusUpdatedAtRef.current || undefined
              };
              const reMerged = res.remoteSnapshot
                ? mergeSnapshots3Way(capturedBase, latestLocalPayload, res.remoteSnapshot, policy)
                : { merged: latestLocalPayload, conflicts: [] as SyncConflict[] };
              reconcilePrefsFromMerged(reMerged.merged);
              applyFocusAndMergedSnapshot(reMerged.merged);
              if (reMerged.conflicts.length > 0) {
                const conflictSyncState: PersistedSyncState = {
                  ...syncStateRef.current,
                  lastSyncedFileId: res.remoteFileId ?? syncStateRef.current.lastSyncedFileId,
                  lastSyncedRevId: res.remoteRevId ?? syncStateRef.current.lastSyncedRevId,
                  baseSnapshot: buildConflictBaseSnapshot(capturedBase, res.remoteSnapshot, reMerged.conflicts)
                };
                syncStateRef.current = conflictSyncState;
                setSyncState(conflictSyncState);
                setSyncOpen(false);
                setPendingConflicts(reMerged.conflicts);
                pendingResyncRef.current = false;
                hadConflicts = true;
                finalResult = {
                  ok: false,
                  status: "conflicts",
                  message: `${reMerged.conflicts.length} Action conflict${reMerged.conflicts.length === 1 ? "" : "s"} require resolution`
                };
                atlasBus.appendSyncLog({
                  source: "action",
                  level: "warn",
                  message: finalResult.message
                });
              } else {
                const nextSyncState: PersistedSyncState = {
                  ...syncStateRef.current,
                  lastSyncedSeq: capturedSeq,
                  lastSyncedFileId: res.remoteFileId,
                  lastSyncedRevId: res.remoteRevId,
                  baseSnapshot: res.remoteSnapshot ?? reMerged.merged
                };
                syncStateRef.current = nextSyncState;
                setSyncState(nextSyncState);
                pendingResyncRef.current = true;
              }
              resolved = true;
              break;
            }

            reconcilePrefsFromMerged(res.merged);
            const finalizedDeletedFocus = applyFocusAndMergedSnapshot(res.merged);
            const syncedState: PersistedSyncState = {
              ...syncStateRef.current,
              localSeq: finalizedDeletedFocus
                ? Math.max(syncStateRef.current.localSeq, capturedSeq) + 1
                : syncStateRef.current.localSeq,
              lastSyncedSeq: capturedSeq,
              lastSyncedFileId: res.remoteFileId,
              lastSyncedRevId: res.remoteRevId,
              baseSnapshot:
                res.remoteSnapshot === null && !res.uploaded
                  ? syncStateRef.current.baseSnapshot
                  : (res.remoteSnapshot ?? res.merged)
            };
            syncStateRef.current = syncedState;
            setSyncState(syncedState);
            if (finalizedDeletedFocus) pendingResyncRef.current = true;
            const summaryParts: string[] = [];
            if (res.stats.cloudToLocal > 0) summaryParts.push(`${res.stats.cloudToLocal} ↓ cloud`);
            if (res.stats.localToCloud > 0) summaryParts.push(`${res.stats.localToCloud} ↑ local`);
            if (res.stats.autoResolved > 0) summaryParts.push(`${res.stats.autoResolved} auto-merged`);
            const summaryText = summaryParts.length > 0 ? summaryParts.join(" · ") : "Up to date";

            setDriveMeta((m) => ({
              ...m,
              connected: true,
              accountEmail: m.accountEmail || "Google User",
              lastSyncedAt: Date.now(),
              syncCount: res.uploaded ? m.syncCount + 1 : m.syncCount,
              lastSummary: summaryText
            }));

            if (!silent) {
              AudioEngine.playCompletionTone(toneSettings);
              showToast(`Synced ✓ (${summaryText})`);
            } else if (res.stats.cloudToLocal > 0) {
              showToast(`Synced from Cloud (${summaryText})`);
            }
            finalResult = { ok: true, status: "synced", message: summaryText };
            atlasBus.appendSyncLog({
              source: "action",
              level: "success",
              message: `Action synced (${summaryText})`
            });
            resolved = true;
            break;
          }

          if (!resolved) {
            finalResult = {
              ok: false,
              status: "retry_conflict",
              message: "Drive changed concurrently — retrying sync"
            };
            atlasBus.appendSyncLog({
              source: "action",
              level: "warn",
              message: finalResult.message
            });
            if (atlasBus.isAutoSyncEnabled() && driveConnectedRef.current && isOnlineRef.current && !atlasBus.isOffline()) {
              const delayMs = Math.min(120_000, 5000 * Math.pow(3, backoffAttemptRef.current));
              backoffAttemptRef.current = Math.min(4, backoffAttemptRef.current + 1);
              retryTimerRef.current = window.setTimeout(() => {
                if (atlasBus.isAutoSyncEnabled()) {
                  void runDriveSyncRef.current({ silent: true, uploadIfClean: true });
                }
              }, delayMs);
            }
            if (!silent) {
              showToast("Drive changed concurrently — please retry Sync Now");
            }
            break;
          }
          if (hadConflicts) break;
        } while (pendingResyncRef.current && driveConnectedRef.current && isOnlineRef.current && !atlasBus.isOffline());
        return finalResult;
      } catch (err) {
        const errMessage = err instanceof Error ? err.message : "Sync failed";
        atlasBus.appendSyncLog({
          source: "action",
          level: "error",
          message: "Action sync failed",
          detail: errMessage
        });
        setSyncError(true);
        setLastSyncError?.(errMessage);
        if (atlasBus.isAutoSyncEnabled() && driveConnectedRef.current && isOnlineRef.current && !atlasBus.isOffline()) {
          const delayMs = Math.min(120_000, 5000 * Math.pow(3, backoffAttemptRef.current));
          backoffAttemptRef.current = Math.min(4, backoffAttemptRef.current + 1);
          retryTimerRef.current = window.setTimeout(() => {
            if (atlasBus.isAutoSyncEnabled()) {
              void runDriveSyncRef.current({ silent: true, uploadIfClean: true });
            }
          }, delayMs);
        }
        if (!silent) showToast(errMessage);
        return { ok: false, status: "error", message: errMessage };
      } finally {
        atlasBus.setSyncProgress("action", null);
        syncInFlightRef.current = false;
        setSyncing(false);
      }
    },
    [allocateNextKeyNum, setSnapshot, setSyncError, setSyncing, toneSettings, showToast]
  );
  const runDriveSyncRef = useRef(runDriveSync);
  runDriveSyncRef.current = runDriveSync;
  const handleSyncNow = () => runDriveSync({ silent: false, uploadIfClean: true });
  return { runDriveSync, handleSyncNow };
}
