import type { ActiveFocusState, FocusSession, Interruption, TesseraItem } from "./types.ts";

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
  const remainingSec = Math.max(0, nextPlannedSec - elapsedSec);
  if (remainingSec <= 0) {
    return {
      ...state,
      plannedSec: nextPlannedSec,
      remainingSec: 0,
      completed: true,
      running: false,
      accumulatedMs: elapsedMs,
      lastResumedAt: null
    };
  }
  return {
    ...state,
    plannedSec: nextPlannedSec,
    remainingSec,
    completed: false,
    running: true,
    accumulatedMs: elapsedMs,
    lastResumedAt: nowTs
  };
}
