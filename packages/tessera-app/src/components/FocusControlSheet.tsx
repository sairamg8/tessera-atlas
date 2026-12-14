import { type Dispatch, type SetStateAction } from "react";
import type { ActiveFocusState, TesseraItem } from "@tessera/core";
import { formatFocusDisplay } from "@tessera/core";
import { Check, ChevronDown, X } from "lucide-react";
import { useSheetSwipeDismiss } from "../hooks/useSheetSwipeDismiss";

interface FocusControlSheetProps {
  open: boolean;
  androidUi: boolean;
  activeFocus: ActiveFocusState;
  activeFocusItem: TesseraItem;
  statusText: string;
  isWarning: boolean;
  isTimeUp: boolean;
  pauseActionLabel: string;
  onClose: () => void;
  onPrimaryAction: () => void;
  onExtendFocus: () => void;
  onHoldOrBlockFocus: (status: "on_hold" | "blocked") => void;
  onCompleteFocus: () => void;
  onStopFocus: () => void;
  onStopAlarm?: () => void;
  setFocusSheetOpen?: Dispatch<SetStateAction<boolean>>;
}

export function FocusControlSheet({
  open,
  androidUi,
  activeFocus,
  activeFocusItem,
  statusText,
  isWarning,
  isTimeUp,
  pauseActionLabel,
  onClose,
  onPrimaryAction,
  onExtendFocus,
  onHoldOrBlockFocus,
  onCompleteFocus,
  onStopFocus,
  onStopAlarm
}: FocusControlSheetProps) {
  const { sheetRef, sheetSwipeHandlers } = useSheetSwipeDismiss({ onDismiss: onClose });
  if (!open) return null;

  const content = (
    <>
      <div className="android-focus-sheet-hero">
        <span className={`android-focus-badge ${isWarning ? "overtime" : ""}`}>{statusText}</span>
        <div className={`android-focus-sheet-clock ${isWarning ? "overtime" : ""}`}>
          {formatFocusDisplay(activeFocus)}
        </div>
        <div className="android-focus-sheet-task">
          {activeFocusItem.key} · {activeFocusItem.title}
        </div>
      </div>

      <div className="android-focus-sheet-grid">
        <button
          type="button"
          className={`pill-btn android-focus-action-btn ${isTimeUp ? "time-up-cta" : ""}`}
          onClick={onPrimaryAction}
        >
          {pauseActionLabel}
        </button>
        <button
          type="button"
          className="pill-btn android-focus-action-btn"
          disabled={activeFocusItem.estimatedMin >= 480}
          title={
            activeFocusItem.estimatedMin >= 480
              ? "Task estimate is at the 480m limit"
              : "Increase the timer and task estimate"
          }
          onClick={onExtendFocus}
        >
          Extend
        </button>
        <button
          type="button"
          className="pill-btn android-focus-action-btn"
          style={{ color: "var(--spark)" }}
          onClick={() => {
            onClose();
            onHoldOrBlockFocus("on_hold");
          }}
        >
          Hold
        </button>
        <button
          type="button"
          className="pill-btn android-focus-action-btn"
          style={{ color: "var(--danger)" }}
          onClick={() => {
            onClose();
            onHoldOrBlockFocus("blocked");
          }}
        >
          Blocked
        </button>
      </div>

      <div className="android-focus-sheet-footer">
        <button
          type="button"
          className="primary-btn android-focus-complete-btn"
          onClick={() => {
            onStopAlarm?.();
            onClose();
            onCompleteFocus();
          }}
        >
          <Check size={16} />
          <span>Complete Task</span>
        </button>
        <button
          type="button"
          className="pill-btn android-focus-stop-btn"
          aria-label="Stop Focus and log partial time"
          onClick={() => {
            onClose();
            onStopFocus();
          }}
        >
          <X size={16} />
          <span>Stop</span>
        </button>
      </div>
    </>
  );

  if (androidUi) {
    return (
      <div
        className="android-sheet-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label="Focus Controls"
        onClick={onClose}
      >
        <div
          ref={sheetRef}
          className="android-sheet-panel android-focus-sheet"
          onClick={(e) => e.stopPropagation()}
          {...sheetSwipeHandlers}
        >
          <div className="android-sheet-handle" aria-hidden="true" />
          <button
            type="button"
            className="icon-btn focus-popover-close"
            aria-label="Collapse focus controls"
            onClick={onClose}
          >
            <ChevronDown size={16} />
          </button>
          {content}
        </div>
      </div>
    );
  }

  return (
    <div className="focus-popover-backdrop" onClick={onClose}>
      <div
        className="focus-popover-card"
        role="dialog"
        aria-modal="true"
        aria-label="Focus Controls"
        onClick={(e) => e.stopPropagation()}
      >
        <button type="button" className="icon-btn focus-popover-close" aria-label="Collapse controls" onClick={onClose}>
          <X size={15} />
        </button>
        {content}
      </div>
    </div>
  );
}
