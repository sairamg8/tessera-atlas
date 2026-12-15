import type { ActiveFocusState } from "@tessera/core";
import { enterOvertime, tickActiveFocus, toggleFocusPause } from "@tessera/core";
import type { PendingNativeFocusAction } from "../services/nativeBridge";

export function replayPendingNativeFocusActions(
  initial: ActiveFocusState | null,
  actions: PendingNativeFocusAction[],
  deviceId: string
): { next: ActiveFocusState | null; completeRequested: boolean } {
  let cur = initial;
  let completeRequested = false;

  for (const item of actions) {
    const atMs = typeof item.atMs === "number" && Number.isFinite(item.atMs) ? item.atMs : Date.now();
    if (item.action === "complete") {
      if (cur) {
        cur = cur.running ? tickActiveFocus(cur, atMs).next : cur;
        completeRequested = true;
      }
      continue;
    }
    if (!cur) continue;

    if (item.action === "continue_ot") {
      cur = { ...enterOvertime(cur, atMs), deviceId };
      continue;
    }

    if (item.action === "toggle_pause") {
      if (cur.running) {
        const ticked = tickActiveFocus(cur, atMs).next;
        if (!ticked.running && ticked.completedSoundPlayed && ticked.remainingSec === 0 && !ticked.isOvertime) {
          cur = { ...ticked, deviceId };
        } else {
          cur = { ...toggleFocusPause(ticked, atMs), deviceId };
        }
      } else {
        cur = { ...toggleFocusPause(cur, atMs), deviceId };
      }
    }
  }

  return { next: cur, completeRequested };
}
