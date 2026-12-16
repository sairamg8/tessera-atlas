import { createInitialSnapshot, mergeSnapshots3Way } from "@tessera/core";
import type { ConflictPolicy, PersistedSyncState, SyncConflict, SyncDirectionStats, TesseraSnapshot } from "@tessera/core";

function isUneditedSeedOrBlankSnapshot(local: TesseraSnapshot): boolean {
  const hasRealContent =
    local.items.length > 0 ||
    local.sessions.length > 0 ||
    local.workspaces.filter((w) => !w.deletedAt).length > 1 ||
    (local.clusters ?? []).some((c) => !c.deletedAt) ||
    (local.whiteboards ?? []).some((wb) => !wb.deletedAt && Boolean(wb.sceneJson && wb.sceneJson !== "{}" && wb.sceneJson !== "[]"));
  if (!hasRealContent) return true;
  const seedEpoch = createInitialSnapshot().updatedAt;
  return (
    local.updatedAt === seedEpoch &&
    local.items.every((it) => it.updatedAt <= seedEpoch) &&
    local.sessions.every((s) => s.updatedAt <= seedEpoch)
  );
}

/** Chooses between adopting the remote wholesale (fresh install), a 3-way merge, or local-only. */
export function selectMergeResult(
  local: TesseraSnapshot,
  remoteSnapshot: TesseraSnapshot | null,
  syncState: PersistedSyncState,
  policy: ConflictPolicy
): { merged: TesseraSnapshot; conflicts: SyncConflict[]; stats: SyncDirectionStats } {
  const isUneditedFreshInstall =
    Boolean(remoteSnapshot) &&
    syncState.localSeq === 0 &&
    !syncState.baseSnapshot &&
    isUneditedSeedOrBlankSnapshot(local);
  return isUneditedFreshInstall && remoteSnapshot
    ? {
        merged: remoteSnapshot,
        conflicts: [] as SyncConflict[],
        stats: {
          cloudToLocal: remoteSnapshot.items.filter((it) => !it.deletedAt).length,
          localToCloud: 0,
          autoResolved: 0
        }
      }
    : remoteSnapshot
      ? mergeSnapshots3Way(syncState.baseSnapshot, local, remoteSnapshot, policy)
      : {
          merged: local,
          conflicts: [] as SyncConflict[],
          stats: { cloudToLocal: 0, localToCloud: local.items.length, autoResolved: 0 }
        };
}
