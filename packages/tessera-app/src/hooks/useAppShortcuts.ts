import { useCallback, useEffect, type Dispatch, type MutableRefObject, type RefObject, type SetStateAction } from "react";
import type { AppPreferences, Attachment, SyncConflict, TesseraItem } from "@tessera/core";
import type { DialogConfig, DialogResult } from "../components/modalTypes";
import { hasOpenForeignTesseraOverlay, resolveTesseraShortcutAction } from "./appShortcutPolicy.ts";

interface AppShortcutDependencies {
  isActive?: boolean;
  appRootRef?: RefObject<HTMLDivElement | null>;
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
  isActive = true, appRootRef,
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

  // Cross-mode Escape for portaled FocusCompleteModal & AppDialogModal when Action pane is inactive
  useEffect(() => {
    if (isActive || (!focusCompleteOpen && !dialogConfig)) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || hasOpenForeignTesseraOverlay()) return;
      if (dialogConfig) {
        e.stopPropagation();
        closeDialog(null);
      } else if (focusCompleteOpen) {
        e.stopPropagation();
        onDismissFocusComplete?.();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [isActive, focusCompleteOpen, dialogConfig, closeDialog, onDismissFocusComplete]);

  // Global keyboard shortcuts (isolated from open modals and inactive panes)
  useEffect(() => {
    if (!isActive) return;
    const onKey = (e: KeyboardEvent) => {
      const activeEl = document.activeElement as HTMLElement | null;
      const action = resolveTesseraShortcutAction(e, {
        isActive,
        otherModalOpen,
        anyModalOpen,
        hasZenTarget: Boolean(zenTarget),
        activeElement: activeEl,
        appRootElement: appRootRef?.current ?? null,
        foreignOverlayOpen: hasOpenForeignTesseraOverlay()
      });

      if (action === "toggle_command_palette") {
        e.preventDefault();
        setCmdOpen((o) => !o);
      } else if (action === "save_zen") {
        e.preventDefault();
        setSaveSignal((s) => s + 1);
      } else if (action === "toggle_controls") {
        setPrefs((p) => ({ ...p, controlsHidden: !p.controlsHidden }));
      } else if (action === "escape") {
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
    isActive, appRootRef, zenTarget, anyModalOpen, otherModalOpen, dialogConfig, closeDialog, attemptCloseZen,
    cmdOpen, boardWizardOpen, focusCompleteOpen, hasPreviewAttachment, tonesOpen,
    hasConflicts, syncOpen, deviceAuthLocked, onDismissFocusComplete
  ]);

  return attemptCloseZen;
}
