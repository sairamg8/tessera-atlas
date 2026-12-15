import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { ActiveFocusState, TesseraItem, TesseraSnapshot, Tether, ToneSettings, TaskStatus } from "@tessera/core";
import {
  computeActiveElapsedMs,
  createActiveFocus,
  enterOvertime,
  extendActiveFocus,
  finalizeFocusSession,
  formatFocusDisplay,
  pauseActiveFocus,
  toggleFocusPause,
  updateActiveFocusDuration
} from "@tessera/core";
import { AudioEngine } from "../services/audio";
import { requestWebNotificationPermissionOnce } from "../services/webNotifications";
import { createLocalId } from "../services/createLocalId";
import { checkAndroidNotificationPermission, checkAndroidOverlayPermission, isAndroidFloatingBubbleEnabled, isAndroidNative, requestAndroidNotificationPermission, requestAndroidOverlayPermission } from "../services/storage";
import type { DialogConfig, DialogResult } from "../components/modalTypes";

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
      if (isAndroidNative()) {
        let notifPrompted = false;
        let overlayPrompted = false;
        try {
          notifPrompted = localStorage.getItem("tessera_android_notif_perm_prompted_v1") === "1";
          overlayPrompted = localStorage.getItem("tessera_android_overlay_perm_prompted_v1") === "1";
        } catch {
          notifPrompted = true;
          overlayPrompted = true;
        }
        void checkAndroidNotificationPermission().then((notificationsGranted) => {
          if (!notificationsGranted) {
            if (!notifPrompted) {
              try {
                localStorage.setItem("tessera_android_notif_perm_prompted_v1", "1");
              } catch {
                // Ignore storage write errors
              }
              showToast("Allow Focus Notifications to receive timer completion alerts");
              void requestAndroidNotificationPermission();
            }
            return;
          }
          if (!isAndroidFloatingBubbleEnabled()) return;
          if (overlayPrompted) return;
          void checkAndroidOverlayPermission().then((overlayGranted) => {
            if (!overlayGranted) {
              try {
                localStorage.setItem("tessera_android_overlay_perm_prompted_v1", "1");
              } catch {
                // Ignore storage write errors
              }
              showToast("Enable 'Display over other apps' for the floating timer bubble");
              void requestAndroidOverlayPermission();
            }
          });
        });
      }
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
