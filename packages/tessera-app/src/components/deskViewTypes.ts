import type {
  ActiveFocusState,
  ClusterZone,
  DeskTab,
  TesseraItem,
  Tether,
  TimeFilter,
  VitalityState,
  Workspace
} from "@tessera/core";

export interface DeskViewProps {
  items: TesseraItem[];
  allItems: TesseraItem[];
  overdueItems?: TesseraItem[];
  onRollOverOverdue?: () => void;
  clusters: ClusterZone[];
  tethers: Tether[];
  workspaces: Workspace[];
  deskTabs: DeskTab[];
  activeDeskTabId: string;
  clusterFilter: string | "all";
  activeFocus: ActiveFocusState | null;
  selectedItemId: string | null;
  deskTimeFilter: TimeFilter;
  vitalityFilter: VitalityState | "all";
  controlsHidden: boolean;
  onSelectDeskTab: (tabId: string) => void;
  onAddDeskTab: () => void;
  onDeleteDeskTab: (tabId: string) => void;
  onChangeDeskTimeFilter: (tf: TimeFilter) => void;
  onChangeVitalityFilter: (v: VitalityState | "all") => void;
  onSelectItem: (id: string) => void;
  onMoveItem: (id: string, x: number, y: number) => void;
  onCreateAtPoint: (x: number, y: number, clusterId: string | null) => void;
  onCreateTether: (fromId: string, toId: string) => void;
  onEditTether: (tether: Tether) => void;
  onStartFocus: (id: string) => void;
  onUpdateItem: (id: string, patch: Partial<TesseraItem>) => void;
}
