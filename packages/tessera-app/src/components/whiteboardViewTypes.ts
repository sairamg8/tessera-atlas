import type { TesseraItem, ThemeMode, WhiteboardDoc, Workspace } from "@tessera/core";

export interface WhiteboardViewProps {
  boards: WhiteboardDoc[];
  workspaces: Workspace[];
  items: TesseraItem[];
  activeWorkspaceId: string;
  activeBoardId: string | null;
  sidebarCollapsed: boolean;
  collapsedFolders: Record<string, boolean>;
  theme: ThemeMode;
  onSelectBoard: (boardId: string) => void;
  onToggleSidebar: () => void;
  onToggleFolder: (wsId: string) => void;
  onSaveBoardScene: (boardId: string, sceneJson: string) => void;
  onOpenNewBoardModal: (preset?: { wsId?: string; taskId?: string | null; taskKey?: string | null; defaultTitle?: string }) => void;
  onDeleteBoard: (boardId: string) => void;
}
