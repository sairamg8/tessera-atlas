import type { ActiveFocusState, FocusSession, Interruption, TesseraItem } from "./types.ts";
import { computeActiveElapsedMs } from "./focusSession.ts";

/**
 * Computes Focus Quality Score (0–100) from completion ratio and interruption drag.
 */
export function computeFocusQualityScore(
  plannedSec: number,
  activeElapsedSec: number,
  interruptions: Interruption[]
): number {
  if (!Number.isFinite(plannedSec) || !Number.isFinite(activeElapsedSec) || plannedSec <= 0 || activeElapsedSec <= 0) {
    return 0;
  }
  const completionRatio = Math.min(1, activeElapsedSec / plannedSec);
  const pauseSec = interruptions.reduce((sum, item) => sum + (Number.isFinite(item.durationSeconds) ? Math.max(0, item.durationSeconds) : 0), 0);
  const pausePenalty = Math.min(35, interruptions.length * 6 + Math.floor(pauseSec / 60) * 2);
  return Math.max(10, Math.min(100, Math.round(completionRatio * 100 - pausePenalty)));
}

/** Finalizes an active focus block into an immutable FocusSession ledger entry. */
export function finalizeFocusSession(
  state: ActiveFocusState,
  item: TesseraItem,
  completed: boolean,
  nowTs: number = Date.now()
): FocusSession {
  const closedInterruptions = state.lastPauseAt
    ? [
        ...state.interruptions,
        {
          pausedAt: state.lastPauseAt,
          resumedAt: nowTs,
          durationSeconds: Math.max(1, Math.round((nowTs - state.lastPauseAt) / 1000))
        }
      ]
    : state.interruptions;

  const elapsedSec = Math.floor(computeActiveElapsedMs(state, nowTs) / 1000);
  const actualMinutes = Math.max(1, Math.round(elapsedSec / 60));
  const plannedMinutes = Math.max(1, Math.round(state.plannedSec / 60));

  return {
    id: `sess_${nowTs}_${Math.random().toString(36).slice(2, 7)}`,
    itemId: item.id,
    itemKey: item.key,
    itemTitle: item.title,
    workspaceId: item.workspaceId,
    startTime: state.startedAt,
    endTime: nowTs,
    plannedMinutes,
    actualMinutes,
    interruptions: closedInterruptions,
    fqs: computeFocusQualityScore(state.plannedSec, elapsedSec, closedInterruptions),
    completed,
    updatedAt: nowTs
  };
}
