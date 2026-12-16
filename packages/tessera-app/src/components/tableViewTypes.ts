import type {
  ActiveFocusState,
  BoardTab,
  CardType,
  ClusterZone,
  FocusSession,
  TaskPriority,
  TaskStatus,
  TesseraItem,
  TimeFilter,
  VitalityState,
  Workspace
} from "@tessera/core";
import type { CommitNewItemOptions } from "../hooks/useItemCreation";
import type { PriorityFilter } from "./TableToolbar";

export interface TableViewProps {
  items: TesseraItem[];
  allItems?: TesseraItem[];
  sessions?: FocusSession[];
  overdueItems?: TesseraItem[];
  showOverdueBanner?: boolean;
  onRollOverOverdue?: () => void;
  onShowAllTime?: () => void;
  workspaces: Workspace[];
  clusters: ClusterZone[];
  boardTabs: BoardTab[];
  activeWorkspaceId: string;
  timeFilter?: TimeFilter;
  selectedDateIso?: string | null;
  onSelectDate?: (isoDate: string | null) => void;
  priorityFilter?: PriorityFilter;
  onChangePriorityFilter?: (next: PriorityFilter) => void;
  activeFocus: ActiveFocusState | null;
  autoStartNewTasks: boolean;
  onPersistAutoStart?: (next: boolean) => void;
  showFocusActivity?: boolean;
  androidUi?: boolean;
  pageSize: number;
  onChangePageSize: (next: number) => void;
  onRequestCustomPageSize: () => void;
  onCreateInline: (payload: {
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
  }, opts?: CommitNewItemOptions) => TesseraItem;
  onShowToast?: (message: string, opts?: { actionLabel?: string; onAction?: () => void }) => void;
  onOpenModalCreate: () => void;
  onUpdateItem: (id: string, patch: Partial<TesseraItem>) => void;
  onSelectItem: (id: string) => void;
  onStartFocus: (id: string) => void;
}
