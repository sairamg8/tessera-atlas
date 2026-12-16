import type { ConfirmTrashState, FolderDialogState, NoteMenuState } from "./sidebarModalTypes";
import { ConfirmTrashDialog } from "./ConfirmTrashDialog";
import { FolderDialog } from "./FolderDialog";
import { NoteMenuDialog } from "./NoteMenuDialog";

export type { ConfirmTrashState, FolderDialogState, NoteMenuState } from "./sidebarModalTypes";

interface SidebarModalsProps {
  folderDialog: FolderDialogState;
  folderNameInput: string;
  folderError: string | null;
  setFolderNameInput: (v: string) => void;
  setFolderDialog: (next: FolderDialogState) => void;
  submitFolderDialog: () => Promise<void>;
  deleteFolder: (path: string, mode: "move-to-inbox" | "trash-notes") => Promise<void>;
  noteMenu: NoteMenuState;
  noteRenameInput: string;
  setNoteRenameInput: (v: string) => void;
  setNoteMenu: (next: NoteMenuState) => void;
  folders: string[];
  renameNoteAndLinks: (id: string, nextTitle: string) => void;
  moveNoteToFolder: (id: string, folder: string) => void;
  duplicateNote: (id: string) => string | null;
  togglePinNote: (id: string) => void;
  toggleFavoriteNote: (id: string) => void;
  deleteNote: (id: string) => void;
  onExpandFolder: (folder: string) => void;
  onCloseMobile: () => void;
  confirmTrash: ConfirmTrashState;
  trashedCount: number;
  setConfirmTrash: (next: ConfirmTrashState) => void;
  emptyTrash: () => Promise<void>;
  permanentlyDeleteNote: (id: string) => void;
}


export function SidebarModals({
  folderDialog,
  folderNameInput,
  folderError,
  setFolderNameInput,
  setFolderDialog,
  submitFolderDialog,
  deleteFolder,
  noteMenu,
  noteRenameInput,
  setNoteRenameInput,
  setNoteMenu,
  folders,
  renameNoteAndLinks,
  moveNoteToFolder,
  duplicateNote,
  togglePinNote,
  toggleFavoriteNote,
  deleteNote,
  onExpandFolder,
  onCloseMobile,
  confirmTrash,
  trashedCount,
  setConfirmTrash,
  emptyTrash,
  permanentlyDeleteNote,
}: SidebarModalsProps) {
  return (
    <>
      {folderDialog && (
        <FolderDialog
          folderDialog={folderDialog}
          folderNameInput={folderNameInput}
          folderError={folderError}
          setFolderNameInput={setFolderNameInput}
          setFolderDialog={setFolderDialog}
          submitFolderDialog={submitFolderDialog}
          deleteFolder={deleteFolder}
        />
      )}
      {noteMenu && (
        <NoteMenuDialog
          noteMenu={noteMenu}
          noteRenameInput={noteRenameInput}
          setNoteRenameInput={setNoteRenameInput}
          setNoteMenu={setNoteMenu}
          folders={folders}
          renameNoteAndLinks={renameNoteAndLinks}
          moveNoteToFolder={moveNoteToFolder}
          duplicateNote={duplicateNote}
          togglePinNote={togglePinNote}
          toggleFavoriteNote={toggleFavoriteNote}
          deleteNote={deleteNote}
          onExpandFolder={onExpandFolder}
          onCloseMobile={onCloseMobile}
        />
      )}
      {confirmTrash && (
        <ConfirmTrashDialog
          confirmTrash={confirmTrash}
          trashedCount={trashedCount}
          setConfirmTrash={setConfirmTrash}
          emptyTrash={emptyTrash}
          permanentlyDeleteNote={permanentlyDeleteNote}
        />
      )}
    </>
  );
}
