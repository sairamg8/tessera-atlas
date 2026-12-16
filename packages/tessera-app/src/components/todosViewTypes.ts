import type { ActiveFocusState, CardType, TaskPriority, TaskStatus, TesseraItem, Tether, VitalityState, Workspace } from "@tessera/core";
import { PRIORITY_FOLDERS } from "@tessera/core";
import type { CommitNewItemOptions } from "../hooks/useItemCreation";

export interface TodosViewProps {
  items: TesseraItem[];
  tethers?: Tether[];
  overdueItems: TesseraItem[];
  workspaces?: Workspace[];
  activeWorkspaceId: string;
  defaultWorkspaceId: string;
  activeFocus: ActiveFocusState | null;
  autoCarryForward: boolean;
  expandedPlanning?: boolean;
  onToggleExpandedPlanning?: () => void;
  onRollOverOverdue: () => void;
  onCreateInline: (
    payload: {
      title: string;
      type: CardType;
      status: TaskStatus;
      vitality: VitalityState;
      priority: TaskPriority;
      estimatedMin: number;
      workspaceId: string;
      clusterId: string | null;
      dueDate: string;
      tags: string[];
    },
    opts?: CommitNewItemOptions
  ) => void;
  onUpdateItem: (id: string, patch: Partial<TesseraItem>) => void;
  onSelectItem: (id: string) => void;
  onStartFocus: (id: string) => void;
  onShowToast?: (message: string, opts?: { actionLabel?: string; onAction?: () => void }) => void;
}

export type TodoScope = "today" | "upcoming" | "open" | "done";

export const PRIO_META = new Map(PRIORITY_FOLDERS.map((p) => [p.key, p]));
export const PRIO_CYCLE: TaskPriority[] = ["critical", "high", "medium", "low"];

export function formatHeadingDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric"
  });
}
