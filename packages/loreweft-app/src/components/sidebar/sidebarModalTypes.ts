import type { VaultNote } from "../../types/vault";

export type FolderDialogState =
  | { mode: "create"; parentPath: string }
  | { mode: "rename"; folderPath: string }
  | { mode: "delete"; folderPath: string }
  | null;

export type NoteMenuState = {
  note: VaultNote;
  view: "menu" | "rename" | "move";
} | null;

export type ConfirmTrashState =
  | { kind: "single"; note: VaultNote }
  | { kind: "empty" }
  | null;
