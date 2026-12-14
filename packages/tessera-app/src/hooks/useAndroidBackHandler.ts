import { useEffect } from "react";
import { atlasBus } from "@atlas/shared";
import type { Attachment, SyncConflict, TesseraItem, ViewLens } from "@tessera/core";
import type { DialogConfig, DialogResult } from "../components/modalTypes";

interface AndroidBackDependencies {
  dialogConfig: DialogConfig | null;
  closeDialog: (result: DialogResult | null) => void;
  previewAttachment: Attachment | null;
  setPreviewAttachment: (attachment: Attachment | null) => void;
  pendingConflicts: SyncConflict[];
  setPendingConflicts: (conflicts: SyncConflict[]) => void;
  boardWizardOpen: boolean;
  setBoardWizardOpen: (open: boolean) => void;
  tonesOpen: boolean;
  setTonesOpen: (open: boolean) => void;
  syncOpen: boolean;
  setSyncOpen: (open: boolean) => void;
  cmdOpen: boolean;
  setCmdOpen: (open: boolean) => void;
  focusSheetOpen: boolean;
  setFocusSheetOpen: (open: boolean) => void;
  focusCompleteOpen?: boolean;
  onDismissFocusComplete?: () => void;
  moreSheetOpen: boolean;
  setMoreSheetOpen: (open: boolean) => void;
  zenTarget: { item: TesseraItem; isNew: boolean } | null;
  attemptCloseZen: () => Promise<boolean>;
  activeView?: ViewLens;
  onReturnToTodos?: () => void;
}

export function useAndroidBackHandler({
  dialogConfig, closeDialog, previewAttachment, setPreviewAttachment,
  pendingConflicts, setPendingConflicts, boardWizardOpen, setBoardWizardOpen,
  tonesOpen, setTonesOpen, syncOpen, setSyncOpen, cmdOpen, setCmdOpen,
  focusSheetOpen, setFocusSheetOpen, focusCompleteOpen = false, onDismissFocusComplete,
  moreSheetOpen, setMoreSheetOpen,
  zenTarget, attemptCloseZen,
  activeView, onReturnToTodos
}: AndroidBackDependencies) {
  useEffect(() => {
    return atlasBus.registerTesseraActions({
      handleBack: () => {
        if (dialogConfig) {
          closeDialog(null);
          return true;
        }
        if (cmdOpen) {
          setCmdOpen(false);
          return true;
        }
        if (boardWizardOpen) {
          setBoardWizardOpen(false);
          return true;
        }
        if (focusCompleteOpen) {
          onDismissFocusComplete?.();
          return true;
        }
        if (previewAttachment) {
          setPreviewAttachment(null);
          return true;
        }
        if (tonesOpen) {
          setTonesOpen(false);
          return true;
        }
        if (pendingConflicts.length > 0) {
          setPendingConflicts([]);
          return true;
        }
        if (syncOpen) {
          setSyncOpen(false);
          return true;
        }
        if (focusSheetOpen) {
          setFocusSheetOpen(false);
          return true;
        }
        if (moreSheetOpen) {
          setMoreSheetOpen(false);
          return true;
        }
        if (zenTarget) {
          void attemptCloseZen();
          return true;
        }
        if (typeof document !== "undefined" && document.querySelector(".popover-menu")) {
          window.dispatchEvent(new Event("tessera:close-popovers"));
          document.body.click();
          return true;
        }
        if (activeView && activeView !== "tasks" && onReturnToTodos) {
          onReturnToTodos();
          return true;
        }
        return false;
      }
    });
  }, [
    dialogConfig,
    closeDialog,
    previewAttachment,
    pendingConflicts.length,
    boardWizardOpen,
    tonesOpen,
    syncOpen,
    cmdOpen,
    focusSheetOpen,
    setFocusSheetOpen,
    focusCompleteOpen,
    onDismissFocusComplete,
    moreSheetOpen,
    setMoreSheetOpen,
    zenTarget,
    attemptCloseZen,
    activeView,
    onReturnToTodos
  ]);

}
