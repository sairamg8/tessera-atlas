import type { VaultGet, VaultSet, VaultStore } from "../vaultTypes.ts";

import { createNotesCrudActions } from "./notesCrudActions.ts";
import { createNotesTrashDailyActions } from "./notesTrashDailyActions.ts";
import { createNotesFolderActions } from "./notesFolderActions.ts";

export function createNotesSlice(
  set: VaultSet,
  get: VaultGet
): Pick<
  VaultStore,
  | "createNote"
  | "updateNote"
  | "renameNoteAndLinks"
  | "duplicateNote"
  | "deleteNote"
  | "toggleFavoriteNote"
  | "togglePinNote"
  | "restoreTrashedNote"
  | "permanentlyDeleteNote"
  | "emptyTrash"
  | "openDailyNote"
  | "openTomorrowNote"
  | "createFolder"
  | "renameFolder"
  | "deleteFolder"
  | "moveNoteToFolder"
  | "saveCheckpoint"
  | "restoreCheckpoint"
  | "deleteCheckpoint"
> {
  return {
    ...createNotesCrudActions(set, get),
    ...createNotesTrashDailyActions(set, get),
    ...createNotesFolderActions(set, get),
  };
}
