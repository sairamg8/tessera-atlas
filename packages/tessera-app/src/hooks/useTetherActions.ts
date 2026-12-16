import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { TesseraSnapshot, Tether } from "@tessera/core";
import { AudioEngine } from "../services/audio";
import { createLocalId } from "../services/createLocalId";
import type { DialogConfig, DialogResult } from "../components/modalTypes";

interface Deps {
  snapshotRef: MutableRefObject<TesseraSnapshot>;
  setSnapshot: Dispatch<SetStateAction<TesseraSnapshot>>;
  askDialog: (config: DialogConfig) => Promise<DialogResult | null>;
  showToast: (message: string) => void;
}

export function useTetherActions({ snapshotRef, setSnapshot, askDialog, showToast }: Deps) {
  const hasLiveTetherPair = (tethers: Tether[], a: string, b: string) =>
    tethers.some((t) => !t.deletedAt && ((t.from === a && t.to === b) || (t.from === b && t.to === a)));

  const handleCreateTether = async (fromId: string, toId: string) => {
    if (!fromId || !toId || fromId === toId) return;
    const fromCheck = snapshotRef.current.items.find((i) => i.id === fromId && !i.deletedAt);
    const toCheck = snapshotRef.current.items.find((i) => i.id === toId && !i.deletedAt);
    if (!fromCheck || !toCheck) return;
    if (hasLiveTetherPair(snapshotRef.current.tethers, fromId, toId)) {
      showToast(`${fromCheck.key} and ${toCheck.key} are already linked`);
      return;
    }
    const res = await askDialog({
      title: "Label Synapse Tether",
      message: `Linking to ${toCheck.key}: "${toCheck.title}"`,
      hasInput: true,
      defaultValue: "inspires",
      placeholder: "inspires, builds on, blocks…",
      confirmText: "Link"
    });
    if (!res) return;
    const now = Date.now();
    const fromItem = snapshotRef.current.items.find((i) => i.id === fromId && !i.deletedAt);
    const toItem = snapshotRef.current.items.find((i) => i.id === toId && !i.deletedAt);
    if (!fromItem || !toItem) {
      showToast("Link canceled — item was deleted");
      return;
    }
    if (hasLiveTetherPair(snapshotRef.current.tethers, fromId, toId)) {
      showToast(`${fromItem.key} and ${toItem.key} are already linked`);
      return;
    }
    const tether: Tether = {
      id: createLocalId("t"),
      workspaceId: fromItem.workspaceId,
      from: fromId,
      to: toId,
      label: res.value.trim() || "linked",
      updatedAt: now
    };
    setSnapshot((prev) =>
      hasLiveTetherPair(prev.tethers, fromId, toId)
        ? prev
        : { ...prev, updatedAt: now, tethers: [...prev.tethers, tether] }
    );
    AudioEngine.playPop(600, 0.06);
  };

  const handleEditTether = async (tether: Tether) => {
    const res = await askDialog({
      title: "Edit Synapse Tether",
      message: "Rename tether label (leave blank to keep, or clear & confirm to unlink):",
      hasInput: true,
      defaultValue: tether.label,
      confirmText: "Update"
    });
    if (!res) return;
    const trimmed = res.value.trim();
    const now = Date.now();
    setSnapshot((prev) => ({
      ...prev,
      updatedAt: now,
      tethers: prev.tethers.map((t) =>
        t.id === tether.id
          ? trimmed
            ? { ...t, label: trimmed, updatedAt: now }
            : { ...t, deletedAt: now, updatedAt: now }
          : t
      )
    }));
  };

  const handleDeleteTether = (tetherId: string) => {
    const now = Date.now();
    setSnapshot((prev) => ({
      ...prev,
      updatedAt: now,
      tethers: prev.tethers.map((t) =>
        t.id === tetherId ? { ...t, deletedAt: now, updatedAt: now } : t
      )
    }));
    showToast("Tether unlinked");
  };

  return { handleCreateTether, handleEditTether, handleDeleteTether };
}
