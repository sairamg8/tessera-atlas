import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import { useCallback, useRef } from "react";
import type { ActiveFocusState, AppPreferences, TesseraItem, TesseraSnapshot, TaskStatus } from "@tessera/core";
import { computeActiveElapsedMs, createActiveFocus, finalizeFocusSession, pauseActiveFocus, sanitizeDueDate, toLocalIsoDate, updateActiveFocusDuration } from "@tessera/core";
import { AudioEngine } from "../services/audio";
import type { DialogConfig, DialogResult } from "../components/modalTypes";
import type { ItemDraftInput } from "./useItemCreation";
import { resolveTaskCreationAutoStart } from "./itemCreationPolicy";

interface ZenDraftDependencies {
  snapshot: TesseraSnapshot;
  snapshotRef: MutableRefObject<TesseraSnapshot>;
  prefs: AppPreferences;
  activeFocusRef: MutableRefObject<ActiveFocusState | null>;
  zenDirtyRef: MutableRefObject<boolean>;
  setActiveFocus: Dispatch<SetStateAction<ActiveFocusState | null>>;
  setPrefs: Dispatch<SetStateAction<AppPreferences>>;
  setSnapshot: Dispatch<SetStateAction<TesseraSnapshot>>;
  setZenTarget: Dispatch<SetStateAction<{ item: TesseraItem; isNew: boolean; openToken?: number } | null>>;
  askDialog: (config: DialogConfig) => Promise<DialogResult | null>;
  showToast: (message: string) => void;
  allocateNextKeyNum: (items: TesseraItem[], currentNext: number) => number;
  buildItemObject: (partial: ItemDraftInput) => TesseraItem;
  deviceId?: string;
  onRequestStartFocus?: (item: TesseraItem) => void;
}

function toDraftInput(item: TesseraItem, title: string, todayIso: string): ItemDraftInput {
  const safeDueDate =
    item.dueDate === null || item.dueDate === undefined
      ? null
      : sanitizeDueDate(item.dueDate, { minIso: todayIso }) ?? todayIso;
  return {
    title,
    body: item.body,
    type: item.type,
    status: item.status,
    vitality: item.vitality,
    priority: item.priority,
    estimatedMin: item.estimatedMin,
    workspaceId: item.workspaceId,
    clusterId: item.clusterId,
    tags: [...item.tags],
    items: item.items ? structuredClone(item.items) : undefined,
    attachments: item.attachments ? structuredClone(item.attachments) : undefined,
    attribution: item.attribution,
    sketchDataUrl: item.sketchDataUrl,
    dueDate: safeDueDate,
    accent: item.accent
  };
}

export function useZenDraftActions({
  snapshot, snapshotRef, prefs, activeFocusRef, zenDirtyRef, setActiveFocus, setPrefs,
  setSnapshot, setZenTarget, askDialog, showToast, allocateNextKeyNum, buildItemObject, deviceId = "web", onRequestStartFocus
}: ZenDraftDependencies) {
  const openTokenRef = useRef(0);

  const openItemInZen = useCallback(
    async (itemId: string) => {
      if (zenDirtyRef.current) {
        const res = await askDialog({
          title: "Unsaved Changes",
          message: "Discard unsaved edits in the current note?",
          confirmText: "Discard",
          danger: true
        });
        if (!res) return;
      }
      const found = snapshotRef.current.items.find((i) => i.id === itemId && !i.deletedAt);
      if (found) {
        zenDirtyRef.current = false;
        openTokenRef.current += 1;
        setZenTarget({ item: found, isNew: false, openToken: openTokenRef.current });
      }
    },
    [askDialog, snapshotRef, zenDirtyRef]
  );

  const openNewDraftInZen = useCallback(
    async (partial: Partial<Parameters<typeof buildItemObject>[0]> = {}) => {
      if (zenDirtyRef.current) {
        const res = await askDialog({
          title: "Unsaved Changes",
          message: "Discard unsaved edits in the current note?",
          confirmText: "Discard",
          danger: true
        });
        if (!res) return;
      }
      const draft = buildItemObject({ title: "", ...partial });
      zenDirtyRef.current = false;
      openTokenRef.current += 1;
      setZenTarget({ item: draft, isNew: true, openToken: openTokenRef.current });
    },
    [askDialog, buildItemObject, zenDirtyRef]
  );

  const handleSaveZenDraft = useCallback(
    (draft: TesseraItem, isNew: boolean, opts?: { closeAfter?: boolean; autoStart?: boolean; skipAutoStart?: boolean; baseItem?: TesseraItem | null; hasExplicitTitle?: boolean }): TesseraItem | null => {
      const now = Date.now();
      const todayIso = toLocalIsoDate(now);
      const singleWip = prefs.singleWipMode !== false;
      const latestItems = snapshotRef.current.items;
      const latest = isNew ? null : latestItems.find((it) => it.id === draft.id && !it.deletedAt);
      if (!isNew && !latest) { showToast("This task was deleted elsewhere. Duplicate the draft to keep your edits."); return null; }
      const base = opts?.baseItem ?? null;
      const draftChanges = isNew ? draft : Object.fromEntries((Object.keys(draft) as Array<keyof TesseraItem>)
        .filter((key) => !base || JSON.stringify(draft[key]) !== JSON.stringify(base[key])).map((key) => [key, draft[key]]));
      const merged = { ...(latest ?? {}), ...draftChanges } as TesseraItem;
      const safeTitle = merged.title.trim() || "Untitled";
      const safeEst = typeof merged.estimatedMin === "number" && Number.isFinite(merged.estimatedMin) ? Math.min(480, Math.max(1, Math.round(merged.estimatedMin))) : 25;
      let safeDueDate = merged.dueDate ?? null;
      let safeCarriedFrom = merged.carriedFromDate ?? null;
      if (isNew) {
        safeDueDate = safeDueDate === null ? null : sanitizeDueDate(safeDueDate, { minIso: todayIso }) ?? todayIso;
        safeCarriedFrom = null;
      } else if (draftChanges.dueDate !== undefined) {
        const sanitized = sanitizeDueDate(safeDueDate);
        if (sanitized === null) {
          safeDueDate = null;
          safeCarriedFrom = null;
        } else if (merged.status !== "done" && sanitized < todayIso) {
          safeDueDate = todayIso;
          safeCarriedFrom = null;
        } else {
          safeDueDate = sanitized;
          if (sanitized >= todayIso) safeCarriedFrom = null;
        }
      }
      let saved = { ...merged, title: safeTitle, estimatedMin: safeEst, dueDate: safeDueDate, carriedFromDate: safeCarriedFrom, updatedAt: now } as TesseraItem;
      const curFocus = activeFocusRef.current;
      const autoStartPlan = isNew
        ? resolveTaskCreationAutoStart({
            autoStartPref: prefs.autoStartNewTasks,
            autoStartOverride: opts?.autoStart,
            skipAutoStart: opts?.skipAutoStart,
            hasActiveFocus: Boolean(curFocus),
            hasExplicitTitle: opts?.hasExplicitTitle ?? Boolean(draft.title.trim()),
            requestedStatus: draft.status
          })
        : { startImmediately: false, requestFocusSwitch: false, nextStatus: saved.status };
      if (isNew) saved = { ...saved, status: autoStartPlan.nextStatus };
      let loggedSession: ReturnType<typeof finalizeFocusSession> | null = null;
      let extraLoggedMin = 0;
      const autoHeld = singleWip && saved.status === "inprogress" ? latestItems.filter((it) => it.id !== saved.id && !it.deletedAt && it.status === "inprogress") : [];
      const autoHeldIds = new Set(autoHeld.map((it) => it.id));
      if (curFocus?.itemId === saved.id) {
        if (saved.status === "done") {
          const elapsedSec = Math.floor(computeActiveElapsedMs(curFocus, now) / 1000);
          if (latest && elapsedSec >= 15) { loggedSession = finalizeFocusSession(curFocus, latest, true, now); extraLoggedMin = loggedSession.actualMinutes; }
          setActiveFocus(null);
        } else {
          if (latest && saved.estimatedMin !== latest.estimatedMin) setActiveFocus((cur) => cur ? updateActiveFocusDuration(cur, saved.estimatedMin, latest.loggedMin, now) : cur);
          if (saved.status === "on_hold" || saved.status === "blocked" || saved.status === "todo") setActiveFocus((cur) => cur ? pauseActiveFocus(cur, now) : cur);
        }
      } else if (curFocus && autoHeldIds.has(curFocus.itemId) && curFocus.running) setActiveFocus((cur) => cur ? pauseActiveFocus(cur, now) : cur);
      if (isNew) {
        const nextNum = allocateNextKeyNum(latestItems, prefs.nextKeyNum);
        saved = { ...saved, key: `TES-${nextNum}` };
        setPrefs((p) => ({ ...p, nextKeyNum: nextNum + 1 }));
        setSnapshot((prev) => ({ ...prev, updatedAt: now, items: [saved, ...prev.items.map((it) => autoHeldIds.has(it.id) ? { ...it, status: "on_hold" as TaskStatus, updatedAt: now } : it)] }));
        if (autoStartPlan.startImmediately) setActiveFocus(createActiveFocus(saved, now, deviceId));
        else if (autoStartPlan.requestFocusSwitch) onRequestStartFocus?.(saved);
        showToast(`Created ${saved.key}: "${saved.title}"`);
      } else {
        setSnapshot((prev) => ({ ...prev, updatedAt: now, sessions: loggedSession ? [loggedSession, ...prev.sessions] : prev.sessions,
          items: prev.items.map((it) => it.id === saved.id ? { ...saved, loggedMin: it.loggedMin + extraLoggedMin }
            : autoHeldIds.has(it.id) ? { ...it, status: "on_hold" as TaskStatus, updatedAt: now } : it) }));
        showToast(`Saved ${saved.key}`);
      }
      AudioEngine.playPop(640, 0.06);
      if (opts?.closeAfter) { zenDirtyRef.current = false; setZenTarget(null); } else setZenTarget((prev) => ({ item: saved, isNew: false, openToken: prev?.openToken ?? openTokenRef.current }));
      return saved;
    },
    [prefs.autoStartNewTasks, prefs.singleWipMode, prefs.nextKeyNum, snapshotRef, activeFocusRef, allocateNextKeyNum, deviceId, onRequestStartFocus, showToast]
  );

  const duplicateDraftInZen = useCallback(async (draft: TesseraItem) => {
    const isExistingItem = snapshotRef.current.items.some((it) => it.id === draft.id && !it.deletedAt);
    if (isExistingItem && zenDirtyRef.current) {
      const ok = await askDialog({
        title: "Discard edits on original note?",
        message: "Duplicating opens a new unsaved copy. Your unsaved edits on the original note will be discarded.",
        confirmText: "Discard & Duplicate",
        danger: true
      });
      if (!ok) return;
    }
    const copy = buildItemObject(toDraftInput(draft, `${draft.title || "Untitled"} (Copy)`, toLocalIsoDate(Date.now())));
    openTokenRef.current += 1;
    setZenTarget({ item: copy, isNew: true, openToken: openTokenRef.current });
  }, [askDialog, buildItemObject, setZenTarget, snapshotRef, zenDirtyRef]);

  const recoverDeletedDraft = useCallback((draft: TesseraItem) => {
    const recovered = buildItemObject(toDraftInput(draft, draft.title || "Untitled", toLocalIsoDate(Date.now())));
    return handleSaveZenDraft(recovered, true, { closeAfter: true, skipAutoStart: true });
  }, [buildItemObject, handleSaveZenDraft]);

  return { openItemInZen, openNewDraftInZen, handleSaveZenDraft, duplicateDraftInZen, recoverDeletedDraft };
}
