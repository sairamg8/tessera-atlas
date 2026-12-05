import type { TaskStatus } from "@tessera/core";

/** Statuses eligible for automatic or requested focus timer start on creation. */
export function canStatusAutoStart(status?: TaskStatus): boolean {
  return status === undefined || status === "todo" || status === "inprogress";
}

/** Default per-task auto-start toggle value derived from settings, focus state, and draft status. */
export function getDefaultAutoStartOnCreate(params: {
  autoStartPref?: boolean;
  hasActiveFocus: boolean;
  status?: TaskStatus;
}): boolean {
  return params.autoStartPref !== false && !params.hasActiveFocus && canStatusAutoStart(params.status);
}

export interface AutoStartResolution {
  startImmediately: boolean;
  requestFocusSwitch: boolean;
  nextStatus: TaskStatus;
}

/** Resolves status and focus-timer actions when committing a newly created task. */
export function resolveTaskCreationAutoStart(params: {
  autoStartPref?: boolean;
  autoStartOverride?: boolean;
  skipAutoStart?: boolean;
  hasActiveFocus: boolean;
  hasExplicitTitle: boolean;
  requestedStatus?: TaskStatus;
}): AutoStartResolution {
  const baseStatus = params.requestedStatus ?? "todo";
  if (params.skipAutoStart || !params.hasExplicitTitle) {
    return {
      startImmediately: false,
      requestFocusSwitch: false,
      nextStatus: baseStatus
    };
  }

  const wantsAutoStart =
    params.autoStartOverride !== undefined
      ? params.autoStartOverride
      : params.autoStartPref !== false && canStatusAutoStart(baseStatus) && !params.hasActiveFocus;

  if (!wantsAutoStart) {
    return {
      startImmediately: false,
      requestFocusSwitch: false,
      nextStatus: baseStatus
    };
  }

  if (params.hasActiveFocus) {
    // Keep status non-disruptive until the user confirms switching active focus.
    return {
      startImmediately: false,
      requestFocusSwitch: params.autoStartOverride === true,
      nextStatus: canStatusAutoStart(baseStatus) && baseStatus !== "inprogress" ? baseStatus : "todo"
    };
  }

  return {
    startImmediately: true,
    requestFocusSwitch: false,
    nextStatus: "inprogress"
  };
}
