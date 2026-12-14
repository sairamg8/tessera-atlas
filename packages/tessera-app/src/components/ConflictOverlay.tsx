import type { Dispatch, SetStateAction } from "react";
import type { PersistedSyncState, SyncConflict, TesseraItem, TesseraSnapshot } from "@tessera/core";
import { ConflictResolverModal } from "./Modals";
import type { ItemDraftInput } from "../hooks/useItemCreation";
import { upsertItemInBaseSnapshot } from "../hooks/driveConflictHelpers";

interface ConflictOverlayProps {
  activeConflict: SyncConflict | null;
  androidUi?: boolean;
  setPendingConflicts: Dispatch<SetStateAction<SyncConflict[]>>;
  setSnapshot: Dispatch<SetStateAction<TesseraSnapshot>>;
  setSyncState: Dispatch<SetStateAction<PersistedSyncState>>;
  commitNewItem: (partial: ItemDraftInput) => TesseraItem;
  showToast: (message: string) => void;
}

export function ConflictOverlay({
  activeConflict, androidUi = false, setPendingConflicts, setSnapshot, setSyncState, commitNewItem, showToast
}: ConflictOverlayProps) {
  return (
    <>
      <ConflictResolverModal
        conflict={activeConflict}
        androidUi={androidUi}
        onClose={() => setPendingConflicts([])}
        onKeepLocal={() => {
          if (!activeConflict) return;
          const now = Date.now();
          setSnapshot((prev) => ({
            ...prev,
            updatedAt: now,
            items: prev.items.map((it) =>
              it.id === activeConflict.itemId ? { ...activeConflict.localItem, updatedAt: now } : it
            )
          }));
          setSyncState((s) => ({
            ...s,
            baseSnapshot: upsertItemInBaseSnapshot(s.baseSnapshot, activeConflict.itemId, activeConflict.remoteItem)
          }));
          setPendingConflicts((q) => q.slice(1));
          showToast("Conflict resolved: Kept local device version");
        }}
        onKeepRemote={(conflict) => {
          const now = Date.now();
          setSnapshot((prev) => ({
            ...prev,
            updatedAt: now,
            items: prev.items.map((it) =>
              it.id === conflict.itemId ? { ...conflict.remoteItem, updatedAt: now } : it
            )
          }));
          setSyncState((s) => ({
            ...s,
            baseSnapshot: upsertItemInBaseSnapshot(s.baseSnapshot, conflict.itemId, conflict.remoteItem)
          }));
          setPendingConflicts((q) => q.slice(1));
          showToast("Conflict resolved: Applied cloud device version");
        }}
        onKeepBoth={(conflict) => {
          const now = Date.now();
          setSnapshot((prev) => ({
            ...prev,
            updatedAt: now,
            items: prev.items.map((it) => (it.id === conflict.itemId ? { ...conflict.localItem, updatedAt: now } : it))
          }));
          setSyncState((s) => ({
            ...s,
            baseSnapshot: upsertItemInBaseSnapshot(s.baseSnapshot, conflict.itemId, conflict.remoteItem)
          }));
          commitNewItem({
            title: `${conflict.remoteItem.title} (Cloud Copy)`,
            body: conflict.remoteItem.body,
            type: conflict.remoteItem.type,
            status: conflict.remoteItem.status,
            vitality: conflict.remoteItem.vitality,
            priority: conflict.remoteItem.priority,
            estimatedMin: conflict.remoteItem.estimatedMin,
            workspaceId: conflict.remoteItem.workspaceId,
            clusterId: conflict.remoteItem.clusterId,
            tags: Array.from(new Set([...conflict.remoteItem.tags, "conflict-copy"])),
            items: conflict.remoteItem.items,
            attachments: conflict.remoteItem.attachments,
            attribution: conflict.remoteItem.attribution,
            sketchDataUrl: conflict.remoteItem.sketchDataUrl,
            dueDate: conflict.remoteItem.dueDate
          });
          setPendingConflicts((q) => q.slice(1));
          showToast("Kept local & saved cloud edit as full Conflict Copy");
        }}
      />
    </>
  );
}
