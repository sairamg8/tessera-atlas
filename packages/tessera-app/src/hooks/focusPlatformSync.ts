import type { ActiveFocusState } from "@tessera/core";

export interface FocusAlarmDismissPlan {
  nextDismissKey: string;
  shouldDismissDesktop: boolean;
  shouldDismissAndroid: boolean;
}

/**
 * Computes whether the useFocusPlatform sync effect should trigger platform alarm dismissal
 * when activeFocus transitions between items or running states.
 *
 * On Android, syncAndroidFocusNotification() already handles both clearing (!activeFocus -> ACTION_STOP)
 * and updating running state (activeFocus.running -> ACTION_UPDATE, which cancels completion
 * notifications and stops any ringing completion alarm natively). Calling dismissAndroidFocusAlarm()
 * from the sync effect creates a race where ACTION_DISMISS_ALARM executes after ACTION_UPDATE.
 * Explicit user silence/dismiss continues to route through useFocusTicker.stopAllAlarms().
 */
export function resolveFocusAlarmDismissPlan(
  activeFocus: Pick<ActiveFocusState, "itemId" | "running"> | null,
  previousDismissKey: string
): FocusAlarmDismissPlan {
  const nextDismissKey = activeFocus ? `${activeFocus.itemId}:${activeFocus.running}` : "none";
  if (nextDismissKey === previousDismissKey) {
    return {
      nextDismissKey,
      shouldDismissDesktop: false,
      shouldDismissAndroid: false
    };
  }
  return {
    nextDismissKey,
    shouldDismissDesktop: !activeFocus || activeFocus.running,
    shouldDismissAndroid: false
  };
}
