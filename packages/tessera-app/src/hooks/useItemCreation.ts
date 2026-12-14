import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import { useCallback, useRef } from "react";
import type {
  ActiveFocusState,
  AppPreferences,
  Attachment,
  CardAccent,
  CardType,
  TaskPriority,
  TaskStatus,
  TesseraItem,
  TesseraSnapshot,
  VitalityState
} from "@tessera/core";
import { ALL_WORKSPACES_ID, createActiveFocus, pauseActiveFocus, sanitizeDueDate, toLocalIsoDate } from "@tessera/core";
import { AudioEngine } from "../services/audio";
import { createLocalId } from "../services/createLocalId";
import { resolveTaskCreationAutoStart } from "./itemCreationPolicy";

export interface CommitNewItemOptions {
  autoStart?: boolean;
}

export interface ItemDraftInput {
  title: string;
  body?: string;
  type?: CardType;
  status?: TaskStatus;
  vitality?: VitalityState;
  priority?: TaskPriority;
  estimatedMin?: number;
  workspaceId?: string;
  clusterId?: string | null;
  tags?: string[];
  items?: TesseraItem["items"];
  attachments?: Attachment[];
  attribution?: string;
  sketchDataUrl?: string;
  dueDate?: string | null;
  accent?: CardAccent;
  x?: number;
  y?: number;
}

interface ItemCreationDependencies {
  snapshot: TesseraSnapshot;
  prefs: AppPreferences;
  activeFocusRef: MutableRefObject<ActiveFocusState | null>;
  setPrefs: Dispatch<SetStateAction<AppPreferences>>;
  setActiveFocus: Dispatch<SetStateAction<ActiveFocusState | null>>;
  setSnapshot: Dispatch<SetStateAction<TesseraSnapshot>>;
  deviceId?: string;
  onRequestStartFocus?: (item: TesseraItem) => void;
}

export function useItemCreation({ snapshot, prefs, activeFocusRef, setPrefs, setActiveFocus, setSnapshot, deviceId = "web", onRequestStartFocus }: ItemCreationDependencies) {
  const nextKeyNumRef = useRef(prefs.nextKeyNum);
  if (prefs.nextKeyNum > nextKeyNumRef.current) {
    nextKeyNumRef.current = prefs.nextKeyNum;
  }

  const allocateNextKeyNum = useCallback(
    (itemsList: TesseraItem[], currentNext: number): number => {
      const maxExisting = itemsList.reduce((max, it) => {
        const m = /^TES-(\d+)$/.exec(it.key);
        return m ? Math.max(max, Number(m[1])) : max;
      }, 0);
      return Math.max(currentNext, maxExisting + 1);
    },
    []
  );

  const buildItemObject = useCallback(
    (partial: ItemDraftInput): TesseraItem => {
      const now = Date.now();
      const firstAliveWs = snapshot.workspaces.find((w) => !w.deletedAt)?.id ?? "ws_eng";
      const wsId =
        partial.workspaceId ||
        (prefs.activeWorkspaceId === ALL_WORKSPACES_ID ? firstAliveWs : prefs.activeWorkspaceId);
      const keyNum = allocateNextKeyNum(snapshot.items, Math.max(prefs.nextKeyNum, nextKeyNumRef.current));
      const safeEst =
        typeof partial.estimatedMin === "number" && Number.isFinite(partial.estimatedMin)
          ? Math.min(480, Math.max(1, Math.round(partial.estimatedMin)))
          : 25;
      const todayIso = toLocalIsoDate(now);
      const safeDueDate =
        partial.dueDate === undefined
          ? todayIso
          : partial.dueDate === null
            ? null
            : sanitizeDueDate(partial.dueDate, { minIso: todayIso }) ?? todayIso;
      return {
        id: createLocalId("n"),
        key: `TES-${keyNum}`,
        workspaceId: wsId,
        clusterId: partial.clusterId ?? null,
        type: partial.type ?? "note",
        title: partial.title,
        body: partial.body ?? "",
        attribution: partial.attribution,
        items: partial.items ?? (partial.type === "checklist" ? [{ id: createLocalId("chk"), text: "First step", done: false }] : undefined),
        sketchDataUrl: partial.sketchDataUrl,
        attachments: partial.attachments ?? [],
        tags: partial.tags ?? [],
        vitality: partial.vitality ?? "spark",
        status: partial.status ?? "todo",
        priority: partial.priority ?? "medium",
        estimatedMin: safeEst,
        loggedMin: 0,
        dueDate: safeDueDate,
        carriedFromDate: null,
        accent: partial.accent ?? "amber",
        x: partial.x ?? 120 + (snapshot.items.length % 4) * 290,
        y: partial.y ?? Math.min(2650, 120 + Math.floor(snapshot.items.length / 4) * 210),
        createdAt: now,
        updatedAt: now
      };
    },
    [prefs.activeWorkspaceId, prefs.nextKeyNum, snapshot.items, snapshot.workspaces, allocateNextKeyNum]
  );

  const commitNewItem = useCallback(
    (partial: Parameters<typeof buildItemObject>[0], opts?: CommitNewItemOptions): TesseraItem => {
      const hasExplicitTitle = Boolean(partial.title.trim());
      const trimmedTitle = partial.title.trim() || "Untitled";
      const curFocus = activeFocusRef.current;
      const autoStartPlan = resolveTaskCreationAutoStart({
        autoStartPref: prefs.autoStartNewTasks,
        autoStartOverride: opts?.autoStart,
        hasActiveFocus: Boolean(curFocus),
        hasExplicitTitle,
        requestedStatus: partial.status
      });
      const newItem = buildItemObject({ ...partial, title: trimmedTitle, status: autoStartPlan.nextStatus });
      const numMatch = /^TES-(\d+)$/.exec(newItem.key);
      const usedNum = numMatch ? Number(numMatch[1]) : nextKeyNumRef.current;
      nextKeyNumRef.current = Math.max(nextKeyNumRef.current, usedNum + 1);
      setPrefs((p) => ({ ...p, nextKeyNum: Math.max(p.nextKeyNum, usedNum + 1) }));

      const singleWip = prefs.singleWipMode !== false;
      if (singleWip && newItem.status === "inprogress" && curFocus && curFocus.running) {
        const focusedItem = snapshot.items.find((it) => it.id === curFocus.itemId && !it.deletedAt);
        if (focusedItem && focusedItem.status === "inprogress") {
          setActiveFocus((cur) => (cur ? pauseActiveFocus(cur, newItem.updatedAt) : cur));
        }
      }

      setSnapshot((prev) => ({
        ...prev,
        updatedAt: newItem.updatedAt,
        items: [
          newItem,
          ...prev.items.map((it) =>
            singleWip && newItem.status === "inprogress" && !it.deletedAt && it.status === "inprogress"
              ? { ...it, status: "on_hold" as TaskStatus, updatedAt: newItem.updatedAt }
              : it
          )
        ]
      }));
      if (autoStartPlan.startImmediately) setActiveFocus(createActiveFocus(newItem, newItem.createdAt, deviceId));
      else if (autoStartPlan.requestFocusSwitch) onRequestStartFocus?.(newItem);
      AudioEngine.playPop(560, 0.06);
      return newItem;
    },
    [buildItemObject, deviceId, onRequestStartFocus, prefs.autoStartNewTasks, prefs.nextKeyNum, prefs.singleWipMode, setActiveFocus, snapshot.items]
  );

  return { allocateNextKeyNum, buildItemObject, commitNewItem };
}
