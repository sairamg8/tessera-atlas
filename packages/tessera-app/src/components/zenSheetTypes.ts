import type { Attachment, BoardTab, ClusterZone, MediaSettings, TesseraItem, Tether, WhiteboardDoc, Workspace } from "@tessera/core";

export interface ZenSheetProps {
  isOpen: boolean;
  item: TesseraItem | null;
  isNewDraft: boolean;
  openToken?: number;
  allItems: TesseraItem[];
  workspaces: Workspace[];
  clusters: ClusterZone[];
  tethers: Tether[];
  whiteboards: WhiteboardDoc[];
  boardTabs?: BoardTab[];
  mediaSettings?: MediaSettings;
  autoStartNewTasks: boolean;
  onPersistAutoStart?: (next: boolean) => void;
  hasActiveFocus: boolean;
  saveSignal: number;
  onDirtyChange: (dirty: boolean) => void;
  onSaveDraft: (draft: TesseraItem, isNew: boolean, opts?: { closeAfter?: boolean; autoStart?: boolean; skipAutoStart?: boolean; baseItem?: TesseraItem | null; hasExplicitTitle?: boolean }) => TesseraItem | null;
  onClose: () => void;
  onDuplicate: (draft: TesseraItem) => void;
  onRecoverDraft: (draft: TesseraItem) => TesseraItem | null;
  onDelete: (id: string) => void;
  onCreateTether: (fromId: string, toId: string) => void | Promise<void>;
  onEditTether: (tether: Tether) => void;
  onDeleteTether: (tetherId: string) => void;
  onOpenLinkedWhiteboard: (savedItem: TesseraItem) => void;
  onPreviewAttachment: (att: Attachment) => void;
  onSelectItem: (id: string) => void;
}
