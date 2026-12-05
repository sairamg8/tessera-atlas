import type { ActiveFocusState, FocusSession, Interruption, TesseraItem } from "./types.ts";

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

/** Computes exact wall-clock active milliseconds including any currently running segment. */
export function computeActiveElapsedMs(state: ActiveFocusState, nowTs: number = Date.now()): number {
  const baseMs = state.accumulatedActiveMs ?? state.activeElapsedSec * 1000;
  if (!state.running || !state.lastResumedAt) return baseMs;
  return baseMs + Math.max(0, nowTs - state.lastResumedAt);
}

/** Creates a fresh single-task focus state anchored to wall-clock time. */
export function createActiveFocus(
  item: TesseraItem,
  nowTs: number = Date.now(),
  deviceId = "web"
): ActiveFocusState {
  const estMin = Math.min(480, Math.max(1, Math.round(Number.isFinite(item.estimatedMin) ? item.estimatedMin : 25)));
  const safeLogged = Number.isFinite(item.loggedMin) ? Math.max(0, item.loggedMin) : 0;
  const remainingMin = Math.max(1, estMin - Math.min(estMin - 1, safeLogged));
  const plannedSec = remainingMin * 60;
  return {
    itemId: item.id,
    workspaceId: item.workspaceId,
    plannedSec,
    remainingSec: plannedSec,
    overtimeSec: 0,
    isOvertime: false,
    completedSoundPlayed: false,
    activeElapsedSec: 0,
    accumulatedActiveMs: 0,
    lastResumedAt: nowTs,
    deviceId,
    running: true,
    startedAt: nowTs,
    lastPauseAt: null,
    interruptions: []
  };
}

/** Toggles pause/resume while flushing wall-clock elapsed ms and recording interruptions. */
export function toggleFocusPause(state: ActiveFocusState, nowTs: number = Date.now()): ActiveFocusState {
  if (state.running) {
    const accumulatedActiveMs = computeActiveElapsedMs(state, nowTs);
    const activeElapsedSec = Math.floor(accumulatedActiveMs / 1000);
    return {
      ...state,
      running: false,
      accumulatedActiveMs,
      lastResumedAt: null,
      activeElapsedSec,
      remainingSec: Math.max(0, state.plannedSec - activeElapsedSec),
      overtimeSec: Math.max(0, activeElapsedSec - state.plannedSec),
      isOvertime: activeElapsedSec >= state.plannedSec,
      lastPauseAt: nowTs
    };
  }
  const pausedDurationSec = state.lastPauseAt
    ? Math.max(1, Math.round((nowTs - state.lastPauseAt) / 1000))
    : 0;
  const nextInterruptions: Interruption[] = state.lastPauseAt
    ? [
        ...state.interruptions,
        { pausedAt: state.lastPauseAt, resumedAt: nowTs, durationSeconds: pausedDurationSec }
      ]
    : state.interruptions;
  return {
    ...state,
    running: true,
    lastResumedAt: nowTs,
    lastPauseAt: null,
    interruptions: nextInterruptions
  };
}

/** Explicitly pauses a running focus timer (used for On Hold / Blocked transitions or reload safety). */
export function pauseActiveFocus(state: ActiveFocusState, nowTs: number = Date.now()): ActiveFocusState {
  return state.running ? toggleFocusPause(state, nowTs) : state;
}

/** Recomputes active focus state from wall-clock elapsed time (immune to browser throttling/sleep). */
export function tickActiveFocus(
  state: ActiveFocusState,
  nowTs: number = Date.now()
): {
  next: ActiveFocusState;
  enteredOvertime: boolean;
  overtimeCheckpoint: boolean;
} {
  if (!state.running) {
    return { next: state, enteredOvertime: false, overtimeCheckpoint: false };
  }
  const elapsedMs = computeActiveElapsedMs(state, nowTs);
  const activeElapsedSec = Math.floor(elapsedMs / 1000);
  const reachedTarget = activeElapsedSec >= state.plannedSec;

  // Pause at 00:00 on first completion so the user must explicitly choose Extend or Continue Overtime
  if (reachedTarget && !state.completedSoundPlayed) {
    return {
      next: {
        ...state,
        running: false,
        accumulatedActiveMs: state.plannedSec * 1000,
        lastResumedAt: null,
        lastPauseAt: null,
        activeElapsedSec: state.plannedSec,
        remainingSec: 0,
        overtimeSec: 0,
        isOvertime: false,
        completedSoundPlayed: true
      },
      enteredOvertime: true,
      overtimeCheckpoint: false
    };
  }

  const isOvertime = reachedTarget;
  const remainingSec = Math.max(0, state.plannedSec - activeElapsedSec);
  const overtimeSec = isOvertime ? Math.max(0, activeElapsedSec - state.plannedSec) : 0;

  const enteredOvertime = false;
  const prevBucket = state.isOvertime ? Math.floor(state.overtimeSec / 900) : 0;
  const nextBucket = isOvertime ? Math.floor(overtimeSec / 900) : 0;
  const overtimeCheckpoint = isOvertime && nextBucket > prevBucket && overtimeSec >= 900;

  return {
    next: {
      ...state,
      activeElapsedSec,
      remainingSec,
      overtimeSec,
      isOvertime,
      completedSoundPlayed: state.completedSoundPlayed || isOvertime
    },
    enteredOvertime,
    overtimeCheckpoint
  };
}

/** Extends the planned target by extraMinutes, returning from Overtime to countdown if needed. */
export function extendActiveFocus(
  state: ActiveFocusState,
  extraMinutes = 15,
  nowTs: number = Date.now()
): ActiveFocusState {
  const safeExtra = Number.isFinite(extraMinutes) ? extraMinutes : 15;
  const addSec = Math.max(1, Math.round(safeExtra)) * 60;
  const currentElapsedSec = Math.floor(computeActiveElapsedMs(state, nowTs) / 1000);
  if (state.isOvertime || currentElapsedSec >= state.plannedSec) {
    const nextPlanned = currentElapsedSec + addSec;
    return {
      ...state,
      activeElapsedSec: currentElapsedSec,
      plannedSec: nextPlanned,
      remainingSec: addSec,
      overtimeSec: 0,
      isOvertime: false,
      completedSoundPlayed: false
    };
  }
  const nextPlanned = state.plannedSec + addSec;
  return {
    ...state,
    activeElapsedSec: currentElapsedSec,
    plannedSec: nextPlanned,
    remainingSec: Math.max(0, nextPlanned - currentElapsedSec)
  };
}

/** Updates planned duration when a task's estimatedMin changes mid-focus (running or paused). */
export function updateActiveFocusDuration(
  state: ActiveFocusState,
  estimatedMin: number,
  loggedMin = 0,
  nowTs: number = Date.now()
): ActiveFocusState {
  const safeEstMin = Math.min(480, Math.max(1, Math.round(Number.isFinite(estimatedMin) ? estimatedMin : 25)));
  const safeLogged = Number.isFinite(loggedMin) ? Math.max(0, loggedMin) : 0;
  const remainingMin = Math.max(1, safeEstMin - Math.min(safeEstMin - 1, safeLogged));
  const nextPlannedSec = remainingMin * 60;
  if (nextPlannedSec === state.plannedSec) return state;

  const totalElapsedMs = computeActiveElapsedMs(state, nowTs);
  const currentElapsedSec = Math.floor(totalElapsedMs / 1000);
  const reachedTarget = currentElapsedSec >= nextPlannedSec;
  const isOvertime = currentElapsedSec > nextPlannedSec;
  const remainingSec = Math.max(0, nextPlannedSec - currentElapsedSec);
  const overtimeSec = isOvertime ? currentElapsedSec - nextPlannedSec : 0;

  if (state.running && reachedTarget && !state.completedSoundPlayed) {
    return {
      ...state,
      running: false,
      accumulatedActiveMs: totalElapsedMs,
      lastResumedAt: null,
      activeElapsedSec: currentElapsedSec,
      plannedSec: nextPlannedSec,
      remainingSec: 0,
      overtimeSec,
      isOvertime,
      completedSoundPlayed: true,
      lastPauseAt: null
    };
  }

  return {
    ...state,
    activeElapsedSec: currentElapsedSec,
    plannedSec: nextPlannedSec,
    remainingSec,
    overtimeSec,
    isOvertime,
    completedSoundPlayed: reachedTarget
  };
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

/** Lightweight optional post-focus break state (kept separate from task-bound ActiveFocusState). */
export interface ActiveBreakState {
  plannedSec: number;
  remainingSec: number;
  accumulatedMs: number;
  lastResumedAt: number | null;
  running: boolean;
  completed: boolean;
  label: string;
}

export function createBreakTimer(
  minutes = 5,
  nowTs: number = Date.now(),
  label = "Recharge Break"
): ActiveBreakState {
  const safeMin = Math.min(60, Math.max(1, Math.round(Number.isFinite(minutes) ? minutes : 5)));
  const plannedSec = safeMin * 60;
  return {
    plannedSec,
    remainingSec: plannedSec,
    accumulatedMs: 0,
    lastResumedAt: nowTs,
    running: true,
    completed: false,
    label
  };
}

export function tickBreakTimer(
  state: ActiveBreakState,
  nowTs: number = Date.now()
): { next: ActiveBreakState; justCompleted: boolean } {
  if (!state.running || state.completed) {
    return { next: state, justCompleted: false };
  }
  const elapsedMs = state.accumulatedMs + (state.lastResumedAt ? Math.max(0, nowTs - state.lastResumedAt) : 0);
  const elapsedSec = Math.floor(elapsedMs / 1000);
  if (elapsedSec >= state.plannedSec) {
    return {
      next: {
        ...state,
        accumulatedMs: state.plannedSec * 1000,
        lastResumedAt: null,
        remainingSec: 0,
        running: false,
        completed: true
      },
      justCompleted: true
    };
  }
  return {
    next: {
      ...state,
      remainingSec: Math.max(0, state.plannedSec - elapsedSec)
    },
    justCompleted: false
  };
}

export function toggleBreakPause(state: ActiveBreakState, nowTs: number = Date.now()): ActiveBreakState {
  if (state.completed) return state;
  if (state.running) {
    const accumulatedMs = state.accumulatedMs + (state.lastResumedAt ? Math.max(0, nowTs - state.lastResumedAt) : 0);
    const elapsedSec = Math.floor(accumulatedMs / 1000);
    return {
      ...state,
      accumulatedMs,
      lastResumedAt: null,
      remainingSec: Math.max(0, state.plannedSec - elapsedSec),
      running: false
    };
  }
  return {
    ...state,
    lastResumedAt: nowTs,
    running: true
  };
}

export function extendBreakTimer(
  state: ActiveBreakState,
  extraMinutes = 5,
  nowTs: number = Date.now()
): ActiveBreakState {
  const safeExtra = Math.min(30, Math.max(1, Math.round(Number.isFinite(extraMinutes) ? extraMinutes : 5)));
  const addSec = safeExtra * 60;
  const elapsedMs = state.accumulatedMs + (state.running && state.lastResumedAt ? Math.max(0, nowTs - state.lastResumedAt) : 0);
  const elapsedSec = Math.floor(elapsedMs / 1000);
  const nextPlannedSec = Math.min(60 * 60, Math.max(state.plannedSec, elapsedSec) + addSec);
  return {
    ...state,
    plannedSec: nextPlannedSec,
    remainingSec: Math.max(0, nextPlannedSec - elapsedSec),
    completed: false,
    running: true,
    accumulatedMs: elapsedMs,
    lastResumedAt: nowTs
  };
}
