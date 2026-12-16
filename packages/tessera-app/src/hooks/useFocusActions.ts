import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { ActiveFocusState, TesseraItem, TesseraSnapshot, ToneSettings, TaskStatus } from "@tessera/core";
import {
  computeActiveElapsedMs,
  createActiveFocus,
  enterOvertime,
  finalizeFocusSession,
  formatFocusDisplay,
  pauseActiveFocus,
  toggleFocusPause
} from "@tessera/core";
import { AudioEngine } from "../services/audio";
import { requestWebNotificationPermissionOnce } from "../services/webNotifications";
import type { DialogConfig, DialogResult } from "../components/modalTypes";
import { promptAndroidFocusPermissions } from "./androidFocusPermissions";
import { useFocusExtend } from "./useFocusExtend";
import { useTetherActions } from "./useTetherActions";

interface FocusActionDependencies {
  snapshot: TesseraSnapshot;
  snapshotRef: MutableRefObject<TesseraSnapshot>;
  activeFocusRef: MutableRefObject<ActiveFocusState | null>;
  setActiveFocus: Dispatch<SetStateAction<ActiveFocusState | null>>;
  setSnapshot: Dispatch<SetStateAction<TesseraSnapshot>>;
  askDialog: (config: DialogConfig) => Promise<DialogResult | null>;
  applyItemUpdateWithWip: (id: string, patch: Partial<TesseraItem>) => void;
  showToast: (message: string) => void;
  toneSettings: ToneSettings;
  singleWipMode?: boolean;
  deviceId?: string;
  onFocusFinished?: (taskKey: string, taskTitle: string, elapsedMin: number) => void;
}

export function useFocusActions({
  snapshot,
  snapshotRef,
  activeFocusRef,
  setActiveFocus,
  setSnapshot,
  askDialog,
  applyItemUpdateWithWip,
  showToast,
  toneSettings,
  singleWipMode = true,
  deviceId = "web",
  onFocusFinished
}: FocusActionDependencies) {
  // FlexPomo Single-Active-Task Focus Lock (accepts id or fresh item object, enforces Auto-Hold)
  const handleStartFocus = useCallback(
    async (itemOrId: string | TesseraItem) => {
      let target =
        typeof itemOrId === "string"
          ? snapshotRef.current.items.find((i) => i.id === itemOrId && !i.deletedAt)
          : itemOrId;
      if (!target) return;
      const requestedTarget = target;

      const curFocus = activeFocusRef.current;
      if (curFocus?.itemId === requestedTarget.id) {
        const now = Date.now();
        if (!curFocus.running && requestedTarget.status !== "inprogress") {
          applyItemUpdateWithWip(requestedTarget.id, { status: "inprogress" });
        }
        const isTimeUp = !curFocus.running && curFocus.completedSoundPlayed && curFocus.remainingSec === 0 && !curFocus.isOvertime;
        setActiveFocus((cur) => (cur ? { ...(isTimeUp ? enterOvertime(cur, now) : toggleFocusPause(cur, now)), deviceId } : cur));
        AudioEngine.playPop(curFocus.running ? 420 : 600, 0.05);
        return;
      }

      if (curFocus && curFocus.itemId !== requestedTarget.id) {
        const curItem = snapshotRef.current.items.find((i) => i.id === curFocus.itemId && !i.deletedAt);
        if (curItem) {
          const isTimeUp = !curFocus.running && curFocus.completedSoundPlayed && curFocus.remainingSec === 0 && !curFocus.isOvertime;
          const res = await askDialog({
            title: "Switch Active Focus?",
            message: curFocus.running
              ? `Currently focusing on "${curItem.title}" (${formatFocusDisplay(curFocus)}). Put "${curItem.key}" On Hold and start "${requestedTarget.title}"?`
              : isTimeUp
                ? `Time is up on "${curItem.title}". Log & hold "${curItem.key}" and start "${requestedTarget.title}"?`
                : `Focus on "${curItem.title}" is paused. Switch to "${requestedTarget.title}"?`,
            confirmText: curFocus.running ? "Hold & Switch" : "Switch Focus",
            cancelText: "Keep Current"
          });
          if (!res) return;

          const latestTarget = snapshotRef.current.items.find((i) => i.id === requestedTarget.id && !i.deletedAt);
          if (!latestTarget) return;
          target = latestTarget;
          const latestFocus = activeFocusRef.current;
          const latestCurItem = latestFocus
            ? snapshotRef.current.items.find((i) => i.id === latestFocus.itemId && !i.deletedAt) ?? null
            : null;
          if (latestFocus && latestCurItem) {
            const now = Date.now();
            const elapsedSec = Math.floor(computeActiveElapsedMs(latestFocus, now) / 1000);
            const sess = elapsedSec >= 15 ? finalizeFocusSession(latestFocus, latestCurItem, false, now) : null;
            setSnapshot((prev) => ({
              ...prev,
              updatedAt: now,
              sessions: sess ? [sess, ...prev.sessions] : prev.sessions,
              items: prev.items.map((it) => {
                if (it.id === latestCurItem.id) {
                  return {
                    ...it,
                    loggedMin: it.loggedMin + (sess?.actualMinutes ?? 0),
                    status: it.status === "inprogress" ? ("on_hold" as TaskStatus) : it.status,
                    updatedAt: now
                  };
                }
                if (it.id === latestTarget.id && it.status !== "inprogress") {
                  return { ...it, status: "inprogress" as TaskStatus, updatedAt: now };
                }
                if (singleWipMode && !it.deletedAt && it.id !== latestTarget.id && it.status === "inprogress") {
                  return { ...it, status: "on_hold" as TaskStatus, updatedAt: now };
                }
                return it;
              })
            }));
            setActiveFocus(createActiveFocus(target, Date.now(), deviceId));
            AudioEngine.playPop(620, 0.07);
            showToast(`Focusing on ${target.key}: ${target.title}`);
            return;
          }
        }
      }

      if (target.status !== "inprogress") {
        applyItemUpdateWithWip(target.id, { status: "inprogress" });
      }
      setActiveFocus(createActiveFocus(target, Date.now(), deviceId));
      AudioEngine.playPop(620, 0.07);
      showToast(`Focusing on ${target.key}: ${target.title}`);
      requestWebNotificationPermissionOnce();
      promptAndroidFocusPermissions(showToast);
    },
    [snapshot.items, snapshotRef, askDialog, applyItemUpdateWithWip, showToast, singleWipMode, deviceId]
  );

  const handleHoldOrBlockFocus = (nextStatus: "on_hold" | "blocked") => {
    const cur = activeFocusRef.current;
    if (!cur) return;
    const now = Date.now();
    const paused = { ...pauseActiveFocus(cur, now), deviceId };
    setActiveFocus(paused);
    applyItemUpdateWithWip(cur.itemId, { status: nextStatus });
    AudioEngine.playPop(400, 0.06);
    showToast(nextStatus === "on_hold" ? "Timer paused · Task set to On Hold" : "Timer paused · Task marked Blocked");
  };

  const handleCompleteFocus = () => {
    const cur = activeFocusRef.current;
    if (!cur) return;
    const now = Date.now();
    const item = snapshotRef.current.items.find((i) => i.id === cur.itemId && !i.deletedAt);
    if (!item) {
      setActiveFocus(null);
      return;
    }
    const elapsedMin = Math.max(1, Math.round(computeActiveElapsedMs(cur, now) / 60_000));
    const completingFromAlarmWait = !cur.running && cur.completedSoundPlayed && cur.remainingSec === 0 && !cur.isOvertime;
    applyItemUpdateWithWip(cur.itemId, { status: "done" });
    if (!completingFromAlarmWait) {
      AudioEngine.playCompletionTone(toneSettings);
    }
    if (onFocusFinished) {
      onFocusFinished(item.key, item.title, elapsedMin);
    }
  };

  const handleStopFocus = () => {
    const cur = activeFocusRef.current;
    if (!cur) return;
    const now = Date.now();
    const item = snapshotRef.current.items.find((i) => i.id === cur.itemId && !i.deletedAt);
    const elapsedSec = Math.floor(computeActiveElapsedMs(cur, now) / 1000);
    if (item && elapsedSec >= 15) {
      const session = finalizeFocusSession(cur, item, false, now);
      setSnapshot((prev) => ({
        ...prev,
        updatedAt: now,
        sessions: [session, ...prev.sessions],
        items: prev.items.map((it) =>
          it.id === item.id
            ? { ...it, loggedMin: it.loggedMin + session.actualMinutes, updatedAt: now }
            : it
        )
      }));
      showToast(`Timer stopped · +${session.actualMinutes}m logged to River`);
    } else {
      showToast("Focus timer stopped");
    }
    setActiveFocus(null);
  };

  const handleLogAndHoldFocus = () => {
    const cur = activeFocusRef.current;
    if (!cur) return;
    const now = Date.now();
    const item = snapshotRef.current.items.find((i) => i.id === cur.itemId && !i.deletedAt);
    const elapsedSec = Math.floor(computeActiveElapsedMs(cur, now) / 1000);
    const session = item && elapsedSec >= 15 ? finalizeFocusSession(cur, item, false, now) : null;
    if (item) {
      setSnapshot((prev) => ({
        ...prev,
        updatedAt: now,
        sessions: session ? [session, ...prev.sessions] : prev.sessions,
        items: prev.items.map((it) =>
          it.id === item.id
            ? {
                ...it,
                loggedMin: it.loggedMin + (session?.actualMinutes ?? 0),
                status: it.status === "inprogress" ? ("on_hold" as TaskStatus) : it.status,
                updatedAt: now
              }
            : it
        )
      }));
    }
    setActiveFocus(null);
    AudioEngine.playPop(440, 0.06);
    showToast(session ? `Logged +${session.actualMinutes}m to River · Task On Hold` : "Task set to On Hold");
  };

  const handleLogAndSwitchFocus = (nextItem: TesseraItem) => {
    const cur = activeFocusRef.current;
    const now = Date.now();
    const curItem = cur ? snapshotRef.current.items.find((i) => i.id === cur.itemId && !i.deletedAt) : null;
    const elapsedSec = cur ? Math.floor(computeActiveElapsedMs(cur, now) / 1000) : 0;
    const session = cur && curItem && elapsedSec >= 15 ? finalizeFocusSession(cur, curItem, false, now) : null;

    setSnapshot((prev) => ({
      ...prev,
      updatedAt: now,
      sessions: session ? [session, ...prev.sessions] : prev.sessions,
      items: prev.items.map((it) => {
        if (curItem && it.id === curItem.id) {
          return {
            ...it,
            loggedMin: it.loggedMin + (session?.actualMinutes ?? 0),
            status: it.status === "inprogress" ? ("on_hold" as TaskStatus) : it.status,
            updatedAt: now
          };
        }
        if (it.id === nextItem.id && it.status !== "inprogress") {
          return { ...it, status: "inprogress" as TaskStatus, updatedAt: now };
        }
        if (singleWipMode && !it.deletedAt && it.id !== nextItem.id && it.status === "inprogress") {
          return { ...it, status: "on_hold" as TaskStatus, updatedAt: now };
        }
        return it;
      })
    }));
    setActiveFocus(createActiveFocus(nextItem, now, deviceId));
    AudioEngine.playPop(640, 0.07);
    showToast(
      session
        ? `Logged +${session.actualMinutes}m · Now focusing on ${nextItem.key}`
        : `Focusing on ${nextItem.key}: ${nextItem.title}`
    );
  };

  const { handleExtendFocus, handleQuickExtendFocus, handleContinueOvertime } = useFocusExtend({
    activeFocusRef,
    snapshotRef,
    setActiveFocus,
    setSnapshot,
    askDialog,
    showToast,
    deviceId
  });

  const { handleCreateTether, handleEditTether, handleDeleteTether } = useTetherActions({
    snapshotRef,
    setSnapshot,
    askDialog,
    showToast
  });

  return {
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
  };
}
