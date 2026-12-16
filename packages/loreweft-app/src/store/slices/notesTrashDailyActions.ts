import {
  addDaysToDateStr,
  computePendingCarryForwards,
  formatLocalDate,
  mergeCarryForwardsIntoBody,
} from "../../lib/dailyTasks.ts";
import { computeNoteRelPath, deleteDiskNote, isDesktopRuntime, saveDiskWorkspaceMeta } from "../../lib/nativeVault.ts";
import type { VaultNote } from "../../types/vault.ts";
import { nextPostResetTimestamp, selectLiveNotes } from "../vaultHelpers.ts";
import { clearDirtyNoteIfNotNewer, recordDirtyNote } from "../dirtyNoteJournal.ts";
import { cancelPendingNoteWrite, noteDiskPathMap, persistActiveWorkspaceSnapshot, scheduleDiskBoardsSave, scheduleDiskCheckpointsSave, scheduleDiskNoteSave } from "../vaultPersistence.ts";
import type { VaultGet, VaultSet, VaultStore } from "../vaultTypes.ts";
import { dropNoteWhiteboards } from "./noteWhiteboardLifecycle.ts";

export function createNotesTrashDailyActions(
  set: VaultSet,
  get: VaultGet
): Pick<VaultStore, "restoreTrashedNote" | "permanentlyDeleteNote" | "emptyTrash" | "openDailyNote" | "openTomorrowNote"> {

  return {
    restoreTrashedNote: (id) => {
      let restored: VaultNote | null = null;
      set((s) => ({
        notes: s.notes.map((n) => {
          if (n.id === id) {
            restored = {
              ...n,
              trashedAt: null,
              updatedAt: nextPostResetTimestamp(s.resetAt, (n.updatedAt ?? 0) + 1),
            };
            return restored;
          }
          return n;
        }),
        activeNoteId: id,
        lastActiveNoteByWorkspace: { ...(s.lastActiveNoteByWorkspace ?? {}), [s.activeWorkspaceId]: id },
        activeMode: "page",
      }));
      if (restored) {
        const wsId = get().activeWorkspaceId;
        recordDirtyNote(wsId, restored);
        scheduleDiskNoteSave(get().diskVaultPath, restored, { workspaceId: wsId, immediate: true });
      }
      persistActiveWorkspaceSnapshot(get(), true);
      get().markDirty();
    },

    permanentlyDeleteNote: (id) => {
      const target = get().notes.find((n) => n.id === id);
      if (!target) return;
      const vaultPath = get().diskVaultPath;
      const wsId = get().activeWorkspaceId;
      cancelPendingNoteWrite(id);
      clearDirtyNoteIfNotNewer(wsId, id, Number.MAX_SAFE_INTEGER);

      set((s) => {
        const remaining = s.notes.filter((n) => n.id !== id);
        const nextBoards = dropNoteWhiteboards(s.canvasBoards.map((b) => {
          const removedNodeIds = new Set(
            b.nodes.filter((cn) => cn.type === "note" && cn.noteId === id).map((cn) => cn.id)
          );
          if (removedNodeIds.size === 0) return b;
          return {
            ...b,
            nodes: b.nodes.filter((cn) => !removedNodeIds.has(cn.id)),
            edges: b.edges.filter((ce) => !removedNodeIds.has(ce.from) && !removedNodeIds.has(ce.to)),
            updatedAt: nextPostResetTimestamp(s.resetAt, (b.updatedAt ?? 0) + 1),
          };
        }), new Set([id]));
        const activeBoard =
          nextBoards.find((b) => b.id === s.activeCanvasBoardId) ?? nextBoards[0];
        const firstLive = selectLiveNotes(remaining)[0];
        const nextCheckpoints = s.checkpoints.filter((cp) => cp.noteId !== id);
        const nextDeleted = {
          ...s.deletedNotes,
          [id]: Math.max(
            s.deletedNotes[id] ?? 0,
            nextPostResetTimestamp(s.resetAt, (target.updatedAt ?? 0) + 1)
          ),
        };
        scheduleDiskCheckpointsSave(s.diskVaultPath, nextCheckpoints, {
          workspaceId: s.activeWorkspaceId,
          immediate: true,
        });
        const nextActiveId = s.activeNoteId === id ? firstLive?.id ?? "" : s.activeNoteId;
        const nextLastActive = { ...(s.lastActiveNoteByWorkspace ?? {}) };
        if (s.activeNoteId === id) {
          if (nextActiveId) nextLastActive[s.activeWorkspaceId] = nextActiveId;
          else delete nextLastActive[s.activeWorkspaceId];
        }
        return {
          notes: remaining,
          deletedNotes: nextDeleted,
          activeNoteId: nextActiveId,
          lastActiveNoteByWorkspace: nextLastActive,
          canvasNodes: activeBoard?.nodes ?? s.canvasNodes,
          canvasEdges: activeBoard?.edges ?? s.canvasEdges,
          canvasBoards: nextBoards,
          activeCanvasBoardId: activeBoard?.id ?? s.activeCanvasBoardId,
          checkpoints: nextCheckpoints,
        };
      });
      if (vaultPath && isDesktopRuntime()) {
        const rel = noteDiskPathMap.get(id) ?? computeNoteRelPath(target.folder, target.title);
        noteDiskPathMap.delete(id);
        deleteDiskNote(vaultPath, rel).catch(() => {});
        scheduleDiskBoardsSave(vaultPath, get().canvasBoards, get().activeCanvasBoardId, {
          workspaceId: get().activeWorkspaceId,
          immediate: true,
        });
        const ws = get().workspaces.find((w) => w.id === get().activeWorkspaceId);
        if (ws) {
          void saveDiskWorkspaceMeta(vaultPath, { ...ws, deletedNotes: get().deletedNotes }).catch(
            () => {}
          );
        }
      }
      persistActiveWorkspaceSnapshot(get(), true);
      get().markDirty();
    },

    emptyTrash: async () => {
      const state = get();
      const trashed = state.notes.filter((n) => Boolean(n.trashedAt));
      if (trashed.length === 0) return;
      const trashedIds = new Set(trashed.map((n) => n.id));
      const vaultPath = state.diskVaultPath;

      for (const t of trashed) {
        cancelPendingNoteWrite(t.id);
        clearDirtyNoteIfNotNewer(state.activeWorkspaceId, t.id, Number.MAX_SAFE_INTEGER);
      }

      const trashedMaxUpdatedAt = trashed.reduce((m, t) => Math.max(m, t.updatedAt ?? 0), 0);
      const deletedAt = nextPostResetTimestamp(state.resetAt, trashedMaxUpdatedAt + 1);
      set((s) => {
        const remaining = s.notes.filter((n) => !trashedIds.has(n.id));
        const nextBoards = dropNoteWhiteboards(s.canvasBoards.map((b) => {
          const removedNodeIds = new Set(
            b.nodes
              .filter((cn) => cn.type === "note" && cn.noteId && trashedIds.has(cn.noteId))
              .map((cn) => cn.id)
          );
          if (removedNodeIds.size === 0) return b;
          return {
            ...b,
            nodes: b.nodes.filter((cn) => !removedNodeIds.has(cn.id)),
            edges: b.edges.filter((ce) => !removedNodeIds.has(ce.from) && !removedNodeIds.has(ce.to)),
            updatedAt: nextPostResetTimestamp(s.resetAt, (b.updatedAt ?? 0) + 1),
          };
        }), trashedIds);
        const activeBoard =
          nextBoards.find((b) => b.id === s.activeCanvasBoardId) ?? nextBoards[0];
        const firstLive = selectLiveNotes(remaining)[0];
        const nextCheckpoints = s.checkpoints.filter((cp) => !trashedIds.has(cp.noteId));
        const nextDeleted = { ...s.deletedNotes };
        const effectiveDeletedAt = nextPostResetTimestamp(s.resetAt, deletedAt);
        for (const tid of trashedIds) {
          nextDeleted[tid] = Math.max(nextDeleted[tid] ?? 0, effectiveDeletedAt);
        }
        scheduleDiskCheckpointsSave(s.diskVaultPath, nextCheckpoints, {
          workspaceId: s.activeWorkspaceId,
          immediate: true,
        });
        const nextActiveId = trashedIds.has(s.activeNoteId) ? firstLive?.id ?? "" : s.activeNoteId;
        const nextLastActive = { ...(s.lastActiveNoteByWorkspace ?? {}) };
        if (trashedIds.has(s.activeNoteId)) {
          if (nextActiveId) nextLastActive[s.activeWorkspaceId] = nextActiveId;
          else delete nextLastActive[s.activeWorkspaceId];
        }
        return {
          notes: remaining,
          deletedNotes: nextDeleted,
          activeNoteId: nextActiveId,
          lastActiveNoteByWorkspace: nextLastActive,
          canvasNodes: activeBoard?.nodes ?? s.canvasNodes,
          canvasEdges: activeBoard?.edges ?? s.canvasEdges,
          canvasBoards: nextBoards,
          activeCanvasBoardId: activeBoard?.id ?? s.activeCanvasBoardId,
          checkpoints: nextCheckpoints,
        };
      });

      if (vaultPath && isDesktopRuntime()) {
        for (const t of trashed) {
          const rel = noteDiskPathMap.get(t.id) ?? computeNoteRelPath(t.folder, t.title);
          noteDiskPathMap.delete(t.id);
          await deleteDiskNote(vaultPath, rel).catch(() => {});
        }
        scheduleDiskBoardsSave(vaultPath, get().canvasBoards, get().activeCanvasBoardId, {
          workspaceId: get().activeWorkspaceId,
          immediate: true,
        });
        const ws = get().workspaces.find((w) => w.id === get().activeWorkspaceId);
        if (ws) {
          await saveDiskWorkspaceMeta(vaultPath, { ...ws, deletedNotes: get().deletedNotes }).catch(
            () => {}
          );
        }
      }
      persistActiveWorkspaceSnapshot(get(), true);
      get().markDirty();
    },

    openDailyNote: () => {
      const today = formatLocalDate();
      const state = get();
      let autoCarry = true;
      try {
        autoCarry = localStorage.getItem("tessera_auto_carry_todos_v1") !== "false";
      } catch {
        // Ignore storage read errors
      }
      const rollovers = autoCarry ? computePendingCarryForwards(state.notes, today) : [];
      const existing = state.notes.find(
        (n) =>
          !n.trashedAt &&
          (n.folder === "Daily" || n.folder.startsWith("Daily/")) &&
          n.title.trim() === today
      );
      if (existing) {
        if (rollovers.length > 0) {
          const mergedBody = mergeCarryForwardsIntoBody(existing.body, rollovers);
          get().updateNote(existing.id, { body: mergedBody }, { immediate: true });
        }
        set((s) => ({
          activeNoteId: existing.id,
          lastActiveNoteByWorkspace: { ...(s.lastActiveNoteByWorkspace ?? {}), [s.activeWorkspaceId]: existing.id },
          activeMode: "page",
        }));
        return;
      }
      const id = get().createNote("Daily", today, true, "in-progress");
      const finalBody =
        rollovers.length > 0 ? mergeCarryForwardsIntoBody("", rollovers) : "";
      get().updateNote(id, {
        tags: ["daily"],
        body: finalBody,
      });
    },

    openTomorrowNote: () => {
      const tomorrow = addDaysToDateStr(formatLocalDate(), 1);
      const existing = get().notes.find(
        (n) =>
          !n.trashedAt &&
          (n.folder === "Daily" || n.folder.startsWith("Daily/")) &&
          n.title.trim() === tomorrow
      );
      if (existing) {
        set((s) => ({
          activeNoteId: existing.id,
          lastActiveNoteByWorkspace: { ...(s.lastActiveNoteByWorkspace ?? {}), [s.activeWorkspaceId]: existing.id },
          activeMode: "page",
        }));
        return;
      }
      const id = get().createNote("Daily", tomorrow, true, "backlog");
      get().updateNote(id, {
        tags: ["daily"],
        body: "",
      });
    },

  };
}
