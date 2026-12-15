import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { registerLoreweftBackHandler } from "../../lib/backStack";
import { formatLocalDate } from "../../lib/dailyTasks";
import type { VaultNote } from "../../types/vault";
import type {
  ConfirmTrashState,
  FolderDialogState,
  NoteMenuState,
} from "./SidebarModals";

interface UseSidebarDialogsArgs {
  isPaneActive: boolean;
  createFolder: (folderPath: string) => Promise<{ ok: boolean; message?: string }>;
  renameFolder: (oldPath: string, newPath: string) => Promise<{ ok: boolean; message?: string }>;
  moveNoteToFolder: (noteId: string, folderPath: string) => void;
  setExpandedFolders: Dispatch<SetStateAction<Record<string, boolean>>>;
}

export function useSidebarDialogs({
  isPaneActive,
  createFolder,
  renameFolder,
  moveNoteToFolder,
  setExpandedFolders,
}: UseSidebarDialogsArgs) {
  const [sidebarWidth, setSidebarWidth] = useState(258);
  const [dragOverFolder, setDragOverFolder] = useState<string | null>(null);
  const [folderDialog, setFolderDialog] = useState<FolderDialogState>(null);
  const [folderNameInput, setFolderNameInput] = useState("");
  const [folderError, setFolderError] = useState<string | null>(null);
  const [noteMenu, setNoteMenu] = useState<NoteMenuState>(null);
  const [noteRenameInput, setNoteRenameInput] = useState("");
  const [confirmTrash, setConfirmTrash] = useState<ConfirmTrashState>(null);
  const [sidebarNotice, setSidebarNotice] = useState<string | null>(null);
  const [todayKey, setTodayKey] = useState(() => formatLocalDate());
  const resizingRef = useRef(false);

  useEffect(() => {
    const refreshDate = () => setTodayKey(formatLocalDate());
    const interval = setInterval(refreshDate, 60_000);
    document.addEventListener("visibilitychange", refreshDate);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshDate);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (confirmTrash) setConfirmTrash(null);
      else if (noteMenu) setNoteMenu(null);
      else if (folderDialog) setFolderDialog(null);
    };
    if (isPaneActive) {
      window.addEventListener("keydown", onKeyDown);
    }
    const offModalBack = confirmTrash || folderDialog
      ? registerLoreweftBackHandler(() => {
          if (confirmTrash) {
            setConfirmTrash(null);
            return true;
          }
          if (folderDialog) {
            setFolderDialog(null);
            return true;
          }
          return false;
        }, 30)
      : undefined;
    const offMenuBack = noteMenu
      ? registerLoreweftBackHandler(() => {
          setNoteMenu(null);
          return true;
        }, 20)
      : undefined;
    return () => {
      if (isPaneActive) {
        window.removeEventListener("keydown", onKeyDown);
      }
      offModalBack?.();
      offMenuBack?.();
    };
  }, [isPaneActive, confirmTrash, noteMenu, folderDialog]);

  const openNoteActions = (note: VaultNote) => {
    setNoteRenameInput(note.title);
    setNoteMenu({ note, view: "menu" });
  };

  const openCreateFolderDialog = (parentPath = "") => {
    setFolderNameInput("");
    setFolderError(null);
    setFolderDialog({ mode: "create", parentPath });
  };

  const openRenameFolderDialog = (folderPath: string) => {
    const leaf = folderPath.split("/").pop() ?? folderPath;
    setFolderNameInput(leaf);
    setFolderError(null);
    setFolderDialog({ mode: "rename", folderPath });
  };

  const submitFolderDialog = async () => {
    if (!folderDialog) return;
    const trimmed = folderNameInput.trim();
    if (!trimmed) {
      setFolderError("Folder name cannot be empty.");
      return;
    }

    if (folderDialog.mode === "create") {
      const fullPath = folderDialog.parentPath
        ? `${folderDialog.parentPath}/${trimmed}`
        : trimmed;
      const res = await createFolder(fullPath);
      if (!res.ok) {
        setFolderError(res.message ?? "Could not create folder.");
        return;
      }
      setExpandedFolders((prev) => ({
        ...prev,
        ...(folderDialog.parentPath ? { [folderDialog.parentPath]: true } : {}),
        [fullPath]: true,
      }));
      setFolderDialog(null);
    } else if (folderDialog.mode === "rename") {
      const parent = folderDialog.folderPath.split("/").slice(0, -1).join("/");
      const nextPath = parent ? `${parent}/${trimmed}` : trimmed;
      const res = await renameFolder(folderDialog.folderPath, nextPath);
      if (!res.ok) {
        setFolderError(res.message ?? "Could not rename folder.");
        return;
      }
      setExpandedFolders((prev) => ({ ...prev, [nextPath]: true }));
      setFolderDialog(null);
    }
  };

  const startSidebarResize = (e: React.PointerEvent) => {
    e.preventDefault();
    resizingRef.current = true;
    const startX = e.clientX;
    const startW = sidebarWidth;
    const onMove = (ev: PointerEvent) => {
      if (!resizingRef.current) return;
      const next = Math.min(420, Math.max(220, startW + (ev.clientX - startX)));
      setSidebarWidth(next);
    };
    const onUp = () => {
      resizingRef.current = false;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const handleFolderDrop = async (e: React.DragEvent, targetFolderPath: string) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverFolder(null);

    const draggedNoteId = e.dataTransfer.getData("application/x-loreweft-note");
    if (draggedNoteId) {
      moveNoteToFolder(draggedNoteId, targetFolderPath);
      setExpandedFolders((prev) => ({ ...prev, [targetFolderPath]: true }));
      return;
    }

    const draggedFolder = e.dataTransfer.getData("application/x-loreweft-folder");
    if (draggedFolder && draggedFolder !== targetFolderPath) {
      const leaf = draggedFolder.split("/").pop() ?? draggedFolder;
      const nextPath = targetFolderPath ? `${targetFolderPath}/${leaf}` : leaf;
      if (nextPath !== draggedFolder) {
        const res = await renameFolder(draggedFolder, nextPath);
        if (!res.ok) {
          setSidebarNotice(res.message ?? "Could not move folder.");
          setTimeout(() => setSidebarNotice(null), 3500);
          return;
        }
        if (targetFolderPath) {
          setExpandedFolders((prev) => ({ ...prev, [targetFolderPath]: true }));
        }
      }
    }
  };

  return {
    sidebarWidth,
    dragOverFolder,
    setDragOverFolder,
    folderDialog,
    setFolderDialog,
    folderNameInput,
    setFolderNameInput,
    folderError,
    noteMenu,
    setNoteMenu,
    noteRenameInput,
    setNoteRenameInput,
    confirmTrash,
    setConfirmTrash,
    sidebarNotice,
    todayKey,
    openNoteActions,
    openCreateFolderDialog,
    openRenameFolderDialog,
    submitFolderDialog,
    startSidebarResize,
    handleFolderDrop,
  };
}
