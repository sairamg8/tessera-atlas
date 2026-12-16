import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import { useEffect, useRef } from "react";
import { atlasBus, type AtlasSyncResult, errorText } from "@atlas/shared";
import type {
  ActiveFocusState,
  AppPreferences,
  Attachment,
  DriveSyncMeta,
  TesseraItem,
  TesseraSnapshot,
} from "@tessera/core";
import { fetchLocalOAuthStatus, refreshLocalOAuthTokenWithStatus } from "../services/storage";
import type { ShowToastOptions } from "./useAppState";
import type { CommitNewItemOptions, ItemDraftInput } from "./useItemCreation";

interface AtlasBridgeDependencies {
  snapshot: TesseraSnapshot;
  snapshotRef: MutableRefObject<TesseraSnapshot>;
  activeFocus: ActiveFocusState | null;
  zenTarget: { item: TesseraItem; isNew: boolean; openToken?: number } | null;
  driveMeta: DriveSyncMeta;
  syncing: boolean;
  syncError: boolean;
  lastSyncError?: string | null;
  conflictCount: number;
  driveConnectedRef: MutableRefObject<boolean>;
  oauthTokenRef: MutableRefObject<{ accessToken: string; expiresAt: number } | null>;
  setDriveMeta: Dispatch<SetStateAction<DriveSyncMeta>>;
  setLocalOAuthConfigured: Dispatch<SetStateAction<boolean>>;
  setPreviewAttachment: Dispatch<SetStateAction<Attachment | null>>;
  setPrefs: Dispatch<SetStateAction<AppPreferences>>;
  resetTesseraBlank: () => void;
  restoreTesseraSnapshot: (snapshotJson: string) => number | null;
  runDriveSync: (opts?: { silent?: boolean; uploadIfClean?: boolean }) => Promise<AtlasSyncResult>;
  commitNewItem: (partial: ItemDraftInput, opts?: CommitNewItemOptions) => TesseraItem;
  openItemInZen: (id: string) => void | Promise<void>;
  showToast: (msg: string, opts?: ShowToastOptions) => void;
}

export function useAtlasBridge({
  snapshot,
  snapshotRef,
  activeFocus,
  zenTarget,
  driveMeta,
  syncing,
  syncError,
  lastSyncError = null,
  conflictCount,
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
  showToast,
}: AtlasBridgeDependencies) {
  const resetTesseraBlankRef = useRef(resetTesseraBlank);
  resetTesseraBlankRef.current = resetTesseraBlank;
  const restoreRef = useRef(restoreTesseraSnapshot);
  restoreRef.current = restoreTesseraSnapshot;

  const runDriveSyncRef = useRef(runDriveSync);
  runDriveSyncRef.current = runDriveSync;

  useEffect(() => {
    return atlasBus.registerTesseraActions({
      reset: () => {
        resetTesseraBlankRef.current();
      },
      restoreSnapshot: (snapshotJson) => restoreRef.current(snapshotJson),
      previewAttachment: (att) => {
        setPreviewAttachment(att as Attachment);
      },
    });
  }, [setPreviewAttachment]);

  useEffect(() => {
    atlasBus.setTesseraState({
      snapshot,
      activeFocusItemId: activeFocus?.itemId ?? null,
      zenItemId: zenTarget?.item.id ?? null,
    });
    atlasBus.setTesseraSyncStatus({
      connected: driveMeta.connected,
      syncing,
      error: syncError,
      lastError: syncError ? lastSyncError ?? "Action sync failed" : null,
      conflictCount,
      email: driveMeta.accountEmail ?? null,
      lastSyncedAt: driveMeta.lastSyncedAt ?? null,
      lastSummary: driveMeta.lastSummary ?? null,
      itemCount: snapshot.items.filter((i) => !i.deletedAt).length,
    });
  }, [snapshot, activeFocus?.itemId, zenTarget?.item.id, driveMeta, syncing, syncError, lastSyncError, conflictCount]);

  useEffect(() => {
    return atlasBus.registerTesseraActions({
      sync: async (opts) => {
        try {
          return await runDriveSyncRef.current({
            silent: Boolean(opts?.silent),
            uploadIfClean: true,
          });
        } catch (err) {
          return {
            ok: false,
            status: "error",
            message: errorText(err, "Action sync failed"),
          };
        }
      },
    });
  }, []);

  useEffect(() => {
    return atlasBus.on("oauth-changed", (detail) => {
      if (!detail || detail.source === "tessera") return;
      if (detail.connected === false) {
        driveConnectedRef.current = false;
        oauthTokenRef.current = null;
        setDriveMeta((m) => ({ ...m, connected: false, accountEmail: null }));
        return;
      }
      if (detail.accessToken) {
        driveConnectedRef.current = true;
        oauthTokenRef.current = {
          accessToken: detail.accessToken,
          expiresAt: Date.now() + 3500_000,
        };
        setDriveMeta((m) => ({
          ...m,
          connected: true,
          accountEmail: detail.email ?? m.accountEmail ?? "Google User",
        }));
      } else if (detail.connected) {
        driveConnectedRef.current = true;
      }
      void (async () => {
        try {
          const st = await fetchLocalOAuthStatus();
          setLocalOAuthConfigured(st.configured);
          if (detail.accessToken) {
            if (st.email) {
              setDriveMeta((m) => ({ ...m, accountEmail: detail.email ?? st.email ?? m.accountEmail }));
            }
          } else if (st.hasRefreshToken) {
            const { token } = await refreshLocalOAuthTokenWithStatus();
            if (token) {
              driveConnectedRef.current = true;
              oauthTokenRef.current = {
                accessToken: token.accessToken,
                expiresAt: token.expiresAt,
              };
              setDriveMeta((m) => ({
                ...m,
                connected: true,
                accountEmail: token.email ?? m.accountEmail,
              }));
            }
          }
        } catch {
          // Ignore cross-tab OAuth probe errors
        }
      })();
    });
  }, [driveConnectedRef, oauthTokenRef, setDriveMeta, setLocalOAuthConfigured]);

  useEffect(() => {
    const offCreate = atlasBus.on("create-tessera-task", (detail) => {
      const title = detail?.title?.trim();
      if (!title) return;
      const created = commitNewItem(
        {
          title,
          body: detail?.body ?? "",
          tags: detail?.tags ?? [],
          status: detail?.autoStart ? "inprogress" : "todo",
          priority: "medium",
          estimatedMin: detail?.estimatedMin ?? 25,
        },
        { autoStart: Boolean(detail?.autoStart) }
      );
      showToast(
        detail?.autoStart
          ? `Created ${created.key} & started Focus`
          : `Created ${created.key} from Loreweft`
      );
    });

    const offFocus = atlasBus.on("focus-tessera-item", (detail) => {
      if (detail?.whiteboardId) {
        setPrefs((p) => ({ ...p, activeWhiteboardId: detail.whiteboardId, view: "whiteboard" }));
        return;
      }
      const targetKey = detail?.itemIdOrKey?.trim();
      if (!targetKey) return;
      const found = snapshotRef.current.items.find(
        (it) =>
          !it.deletedAt &&
          (it.id === targetKey || it.key.toLowerCase() === targetKey.toLowerCase())
      );
      if (found) {
        void openItemInZen(found.id);
      } else {
        showToast("Linked task was deleted or is unavailable");
      }
    });

    return () => {
      offCreate();
      offFocus();
    };
  }, [commitNewItem, openItemInZen, setPrefs, showToast, snapshotRef]);
}
