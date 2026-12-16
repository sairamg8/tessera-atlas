import type { ActiveFocusState, BoardTab, FocusSession, TesseraItem, Workspace } from "@tessera/core";

export interface BoardViewProps {
  items: TesseraItem[];
  allItems?: TesseraItem[];
  sessions?: FocusSession[];
  overdueItems?: TesseraItem[];
  showOverdueBanner?: boolean;
  onRollOverOverdue?: () => void;
  onShowAllTime?: () => void;
  workspaces: Workspace[];
  boardTabs: BoardTab[];
  activeBoardTabId: string;
  selectedDateIso?: string | null;
  onSelectDate?: (isoDate: string | null) => void;
  activeFocus: ActiveFocusState | null;
  androidUi?: boolean;
  showFocusActivity?: boolean;
  onSelectTab: (tabId: string) => void;
  onAddTab: () => void;
  onDeleteTab: (tabId: string) => void;
  onAddColumn: (tabId: string) => void;
  onDeleteColumn: (tabId: string, colKey: string) => void;
  onUpdateItem: (id: string, patch: Partial<TesseraItem>) => void;
  onSelectItem: (id: string) => void;
  onStartFocus: (id: string) => void;
  onCreateInColumn: (mode: "status" | "vitality", columnValue: string) => void;
  onActiveAndroidColChange?: (colKey: string | null) => void;
}
