import { useCallback, useEffect, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { AppPreferences, Attachment, SyncConflict, TesseraItem } from "@tessera/core";
import type { DialogConfig, DialogResult } from "../components/modalTypes";

interface AppShortcutDependencies {
  zenDirtyRef: MutableRefObject<boolean>;
  zenTarget: { item: TesseraItem; isNew: boolean } | null;
  setZenTarget: Dispatch<SetStateAction<{ item: TesseraItem; isNew: boolean } | null>>;
  setSaveSignal: Dispatch<SetStateAction<number>>;
  setCmdOpen: Dispatch<SetStateAction<boolean>>;
  setSyncOpen: Dispatch<SetStateAction<boolean>>;
  setTonesOpen: Dispatch<SetStateAction<boolean>>;
  setBoardWizardOpen: Dispatch<SetStateAction<boolean>>;
  setPendingConflicts: Dispatch<SetStateAction<SyncConflict[]>>;
  setPreviewAttachment: Dispatch<SetStateAction<Attachment | null>>;
  setPrefs: Dispatch<SetStateAction<AppPreferences>>;
  dialogConfig: DialogConfig | null;
  closeDialog: (result: DialogResult | null) => void;
  askDialog: (config: DialogConfig) => Promise<DialogResult | null>;
  cmdOpen: boolean;
  syncOpen: boolean;
  tonesOpen: boolean;
  boardWizardOpen: boolean;
  hasConflicts: boolean;
  hasPreviewAttachment: boolean;
  focusCompleteOpen?: boolean;
  deviceAuthLocked?: boolean;
  onDismissFocusComplete?: () => void;
}

export function useAppShortcuts({
  zenDirtyRef, zenTarget, setZenTarget, setSaveSignal, setCmdOpen, setSyncOpen,
  setTonesOpen, setBoardWizardOpen, setPendingConflicts, setPreviewAttachment,
  setPrefs, dialogConfig, closeDialog, askDialog, cmdOpen, syncOpen, tonesOpen,
  boardWizardOpen, hasConflicts, hasPreviewAttachment, focusCompleteOpen = false,
  deviceAuthLocked = false,
  onDismissFocusComplete
}: AppShortcutDependencies) {
  const attemptCloseZen = useCallback(async (): Promise<boolean> => {
    if (zenDirtyRef.current) {
      const res = await askDialog({
        title: zenTarget?.isNew ? "Discard Draft Note?" : "Discard Unsaved Changes?",
        message: "Your changes haven't been saved yet.",
        confirmText: "Discard",
        danger: true
      });
      if (!res) return false;
    }
    zenDirtyRef.current = false;
    setZenTarget(null);
    return true;
  }, [askDialog, zenDirtyRef, zenTarget?.isNew]);

  const otherModalOpen =
    syncOpen ||
    tonesOpen ||
    boardWizardOpen ||
    hasConflicts ||
    hasPreviewAttachment ||
    focusCompleteOpen ||
    Boolean(dialogConfig);

  const anyModalOpen = cmdOpen || otherModalOpen;

  // Global keyboard shortcuts (isolated from open modals)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === "k" &&
        !otherModalOpen &&
        !(document.activeElement as HTMLElement | null)?.closest?.(".excalidraw")
      ) {
        e.preventDefault();
        setCmdOpen((o) => !o);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s" && zenTarget && !anyModalOpen) {
        e.preventDefault();
        setSaveSignal((s) => s + 1);
      } else if (
        e.key.toLowerCase() === "h" &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !anyModalOpen &&
        !["INPUT", "TEXTAREA", "SELECT"].includes((document.activeElement as HTMLElement | null)?.tagName || "") &&
        !(document.activeElement as HTMLElement | null)?.isContentEditable &&
        !(document.activeElement as HTMLElement | null)?.closest?.(".excalidraw")
      ) {
        setPrefs((p) => ({ ...p, controlsHidden: !p.controlsHidden }));
      } else if (e.key === "Escape") {
        if (dialogConfig) {
          closeDialog(null);
        } else if (cmdOpen) {
          setCmdOpen(false);
        } else if (boardWizardOpen) {
          setBoardWizardOpen(false);
        } else if (focusCompleteOpen) {
          onDismissFocusComplete?.();
        } else if (hasPreviewAttachment) {
          setPreviewAttachment(null);
        } else if (tonesOpen) {
          setTonesOpen(false);
        } else if (hasConflicts) {
          setPendingConflicts([]);
        } else if (syncOpen) {
          if (!deviceAuthLocked) setSyncOpen(false);
        } else if (zenTarget) {
          void attemptCloseZen();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    zenTarget, anyModalOpen, otherModalOpen, dialogConfig, closeDialog, attemptCloseZen,
    cmdOpen, boardWizardOpen, focusCompleteOpen, hasPreviewAttachment, tonesOpen,
    hasConflicts, syncOpen, deviceAuthLocked, onDismissFocusComplete
  ]);

  return attemptCloseZen;
}
