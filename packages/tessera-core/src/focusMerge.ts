import type { ActiveFocusState, TesseraItem, TesseraSnapshot } from "./types.ts";

/** Canonical digest of structural/anchor focus fields (ignoring per-second tick counters). */
export function focusStateDigest(focus: ActiveFocusState | null | undefined): string {
  if (!focus) return "null";
  return JSON.stringify([
    focus.itemId,
    focus.workspaceId,
    focus.running,
    focus.plannedSec,
    focus.isOvertime,
    focus.completedSoundPlayed,
    focus.accumulatedActiveMs,
    focus.lastResumedAt,
    focus.startedAt,
    focus.lastPauseAt,
    focus.deviceId ?? null,
    focus.interruptions
  ]);
}

/** Returns true when two active focus states are structurally equivalent across sync. */
export function isFocusStateEquivalent(
  a: ActiveFocusState | null | undefined,
  b: ActiveFocusState | null | undefined
): boolean {
  return focusStateDigest(a) === focusStateDigest(b);
}

function effectiveFocusTs(focus: ActiveFocusState | null, declaredTs: number): number {
  if (!focus) return declaredTs;
  return Math.max(
    declaredTs,
    focus.startedAt || 0,
    focus.lastResumedAt ?? 0,
    focus.lastPauseAt ?? 0
  );
}

function pickSameItemFocus(
  localFocus: ActiveFocusState,
  localTs: number,
  remoteFocus: ActiveFocusState,
  remoteTs: number
): ActiveFocusState {
  const localEff = effectiveFocusTs(localFocus, localTs);
  const remoteEff = effectiveFocusTs(remoteFocus, remoteTs);
  if (remoteEff > localEff) return remoteFocus;
  if (localEff > remoteEff) return localFocus;
  if (remoteFocus.interruptions.length !== localFocus.interruptions.length) {
    return remoteFocus.interruptions.length > localFocus.interruptions.length ? remoteFocus : localFocus;
  }
  if (remoteFocus.plannedSec !== localFocus.plannedSec) {
    return remoteFocus.plannedSec > localFocus.plannedSec ? remoteFocus : localFocus;
  }
  if (remoteFocus.completedSoundPlayed !== localFocus.completedSoundPlayed) {
    return remoteFocus.completedSoundPlayed ? remoteFocus : localFocus;
  }
  if (remoteFocus.running !== localFocus.running) {
    return remoteFocus.running ? remoteFocus : localFocus;
  }
  return remoteFocus.accumulatedActiveMs > localFocus.accumulatedActiveMs ? remoteFocus : localFocus;
}

/**
 * 3-way merge for ActiveFocusState: prevents an idle device (that never observed
 * a newly started remote timer) from overwriting it with null due to clock skew
 * or older focus timestamps, while respecting explicit stop/clear when base had it.
 */
export function mergeActiveFocus3Way(
  base: TesseraSnapshot | null,
  local: TesseraSnapshot,
  remote: TesseraSnapshot,
  mergedItems: TesseraItem[]
): { activeFocus: ActiveFocusState | null; activeFocusUpdatedAt: number | undefined } {
  const isAlive = (focus: ActiveFocusState | null | undefined): focus is ActiveFocusState => {
    if (!focus) return false;
    const item = mergedItems.find((it) => it.id === focus.itemId && !it.deletedAt);
    if (!item) return false;
    if (item.status === "done" && item.updatedAt > Math.max(focus.startedAt || 0, focus.lastResumedAt ?? 0)) {
      return false;
    }
    return true;
  };

  const localTs = local.activeFocusUpdatedAt ?? 0;
  const remoteTs = remote.activeFocusUpdatedAt ?? 0;
  const localFocus = isAlive(local.activeFocus) ? local.activeFocus : null;
  const remoteFocus = isAlive(remote.activeFocus) ? remote.activeFocus : null;

  if (!localFocus && !remoteFocus) {
    const ts = Math.max(localTs, remoteTs);
    return { activeFocus: null, activeFocusUpdatedAt: ts || undefined };
  }

  if (localFocus && remoteFocus) {
    const localEff = effectiveFocusTs(localFocus, localTs);
    const remoteEff = effectiveFocusTs(remoteFocus, remoteTs);
    const winner =
      localFocus.itemId === remoteFocus.itemId
        ? pickSameItemFocus(localFocus, localTs, remoteFocus, remoteTs)
        : localEff >= remoteEff
          ? localFocus
          : remoteFocus;
    const ts = Math.max(localEff, remoteEff);
    return { activeFocus: winner, activeFocusUpdatedAt: ts || undefined };
  }

  const activeSide = (localFocus ?? remoteFocus)!;
  const activeSideTs = localFocus ? localTs : remoteTs;
  const nullSideTs = localFocus ? remoteTs : localTs;
  const activeEff = effectiveFocusTs(activeSide, activeSideTs);
  const baseHadSameFocus = base?.activeFocus?.itemId === activeSide.itemId;

  if (baseHadSameFocus && nullSideTs > activeEff) {
    const ts = Math.max(localTs, remoteTs);
    return { activeFocus: null, activeFocusUpdatedAt: ts || undefined };
  }

  const ts = Math.max(localTs, remoteTs, activeEff);
  return { activeFocus: activeSide, activeFocusUpdatedAt: ts || undefined };
}
