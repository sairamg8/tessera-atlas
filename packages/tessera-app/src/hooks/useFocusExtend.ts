import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { ActiveFocusState, TesseraSnapshot } from "@tessera/core";
import { enterOvertime, extendActiveFocus, toggleFocusPause } from "@tessera/core";
import { AudioEngine } from "../services/audio";
import type { DialogConfig, DialogResult } from "../components/modalTypes";

interface Deps {
  activeFocusRef: MutableRefObject<ActiveFocusState | null>;
  snapshotRef: MutableRefObject<TesseraSnapshot>;
  setActiveFocus: Dispatch<SetStateAction<ActiveFocusState | null>>;
  setSnapshot: Dispatch<SetStateAction<TesseraSnapshot>>;
  askDialog: (config: DialogConfig) => Promise<DialogResult | null>;
  showToast: (message: string) => void;
  deviceId: string;
}

/** Extend / quick-extend the running task estimate+timer, or continue into overtime. */
export function useFocusExtend({ activeFocusRef, snapshotRef, setActiveFocus, setSnapshot, askDialog, showToast, deviceId }: Deps) {
  const handleExtendFocus = async () => {
    const focus = activeFocusRef.current;
    const item = focus ? snapshotRef.current.items.find((candidate) => candidate.id === focus.itemId && !candidate.deletedAt) : null;
    if (!focus || !item) return;
    const maxExtension = Math.max(0, 480 - Math.max(1, item.estimatedMin || 25));
    if (maxExtension < 1) { showToast("Task estimate is already at the 480m limit"); return; }
    const result = await askDialog({
      title: "Extend task time",
      message: `Add minutes to ${item.key}. The timer and task estimate will both increase (up to 480m total).`,
      hasInput: true, inputType: "number", inputMin: 1, inputMax: maxExtension,
      autoFocusInput: false, quickMinuteOptions: [5, 15, 30].filter((minutes) => minutes <= maxExtension),
      defaultValue: String(Math.min(15, maxExtension)), placeholder: "15", confirmText: "Extend"
    });
    if (!result) return;
    const requestedMinutes = Math.floor(Number(result.value));
    if (!Number.isFinite(requestedMinutes) || requestedMinutes < 1) { showToast("Enter at least 1 minute to extend the task"); return; }
    const latestFocus = activeFocusRef.current;
    const latestItem = snapshotRef.current.items.find((candidate) => candidate.id === focus.itemId && !candidate.deletedAt);
    if (!latestFocus || latestFocus.itemId !== focus.itemId || !latestItem) return;
    const currentEstimate = Math.min(480, Math.max(1, latestItem.estimatedMin || 25));
    const minutesToAdd = Math.min(requestedMinutes, 480 - currentEstimate);
    if (minutesToAdd < 1) { showToast("Task estimate is already at the 480m limit"); return; }
    const now = Date.now();
    const resumeAfterExtension = !latestFocus.running && latestFocus.completedSoundPlayed && latestFocus.remainingSec === 0 && !latestFocus.isOvertime;
    setActiveFocus((current) => {
      if (current?.itemId !== latestItem.id) return current;
      const extended = extendActiveFocus(current, minutesToAdd, now);
      return { ...(resumeAfterExtension ? toggleFocusPause(extended, now) : extended), deviceId };
    });
    setSnapshot((previous) => ({
      ...previous, updatedAt: now,
      items: previous.items.map((candidate) => candidate.id === latestItem.id
        ? { ...candidate, estimatedMin: Math.min(480, candidate.estimatedMin + minutesToAdd), updatedAt: now } : candidate)
    }));
    AudioEngine.playPop(660, 0.06);
    showToast(`Added ${minutesToAdd}m to ${latestItem.key} · ${Math.min(480, currentEstimate + minutesToAdd)}m estimate${resumeAfterExtension ? " · timer resumed" : ""}`);
  };

  const handleQuickExtendFocus = (requestedMinutes: number) => {
    const latestFocus = activeFocusRef.current;
    const latestItem = latestFocus
      ? snapshotRef.current.items.find((candidate) => candidate.id === latestFocus.itemId && !candidate.deletedAt)
      : null;
    if (!latestFocus || !latestItem) return;
    const currentEstimate = Math.min(480, Math.max(1, latestItem.estimatedMin || 25));
    const minutesToAdd = Math.min(Math.max(1, Math.floor(requestedMinutes)), 480 - currentEstimate);
    if (minutesToAdd < 1) {
      showToast("Task estimate is already at the 480m limit");
      return;
    }
    const now = Date.now();
    const resumeAfterExtension = !latestFocus.running && latestFocus.completedSoundPlayed && latestFocus.remainingSec === 0 && !latestFocus.isOvertime;
    setActiveFocus((current) => {
      if (current?.itemId !== latestItem.id) return current;
      const extended = extendActiveFocus(current, minutesToAdd, now);
      return { ...(resumeAfterExtension ? toggleFocusPause(extended, now) : extended), deviceId };
    });
    setSnapshot((previous) => ({
      ...previous,
      updatedAt: now,
      items: previous.items.map((candidate) =>
        candidate.id === latestItem.id
          ? { ...candidate, estimatedMin: Math.min(480, candidate.estimatedMin + minutesToAdd), updatedAt: now }
          : candidate
      )
    }));
    AudioEngine.playPop(660, 0.06);
    showToast(`Added +${minutesToAdd}m to ${latestItem.key} · timer resumed`);
  };

  const handleContinueOvertime = () => {
    const cur = activeFocusRef.current;
    if (!cur || cur.running || !cur.completedSoundPlayed || cur.remainingSec > 0) return;
    const now = Date.now();
    setActiveFocus((current) =>
      current && !current.running && current.completedSoundPlayed && current.remainingSec === 0
        ? { ...enterOvertime(current, now), deviceId }
        : current
    );
    AudioEngine.playPop(620, 0.06);
    showToast("Continuing in Overtime");
  };

  return { handleExtendFocus, handleQuickExtendFocus, handleContinueOvertime };
}
