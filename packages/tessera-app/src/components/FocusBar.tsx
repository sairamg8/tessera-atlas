import { useEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { createPortal } from "react-dom";
import type { ActiveBreakState, ActiveFocusState, TesseraItem } from "@tessera/core";
import { formatClock, formatFocusDisplay, toggleFocusPause } from "@tessera/core";
import { ChevronUp, Coffee, Flame, Pause, Play, X } from "lucide-react";
import type { BreakPromptState } from "../hooks/useBreakTimer";
import { FocusControlSheet } from "./FocusControlSheet";

interface FocusBarProps {
  activeFocus: ActiveFocusState | null;
  activeFocusItem: TesseraItem | null;
  setActiveFocus: Dispatch<SetStateAction<ActiveFocusState | null>>;
  onTogglePause?: () => void;
  handleContinueOvertime?: () => void;
  handleHoldOrBlockFocus: (status: "on_hold" | "blocked") => void;
  handleCompleteFocus: () => void;
  handleExtendFocus: () => void;
  handleStopFocus: () => void;
  activeBreak?: ActiveBreakState | null;
  breakPrompt?: BreakPromptState | null;
  onStartBreak?: (minutes: number) => void;
  onToggleBreak?: () => void;
  onExtendBreak?: (extraMin?: number) => void;
  onDismissBreak?: () => void;
  onDismissBreakPrompt?: () => void;
  onStopAlarm?: () => void;
  onOpenFocusComplete?: () => void;
  androidUi?: boolean;
  focusSheetOpen?: boolean;
  setFocusSheetOpen?: Dispatch<SetStateAction<boolean>>;
}

function renderInFocusPortal(node: ReactNode): ReactNode {
  if (typeof document === "undefined") return node;
  const host = document.querySelector<HTMLElement>(".atlas-focus-portal-host");
  if (host) return createPortal(node, host);
  return createPortal(
    <div className="atlas-scope-tessera" style={{ display: "contents" }}>
      {node}
    </div>,
    document.body
  );
}

export function FocusBar({
  activeFocus, activeFocusItem, setActiveFocus, onTogglePause, handleContinueOvertime,
  handleHoldOrBlockFocus, handleCompleteFocus, handleExtendFocus, handleStopFocus,
  activeBreak = null, breakPrompt = null,
  onStartBreak, onToggleBreak, onExtendBreak, onDismissBreak, onDismissBreakPrompt,
  onStopAlarm, onOpenFocusComplete,
  androidUi = false, focusSheetOpen = false, setFocusSheetOpen
}: FocusBarProps) {
  const [desktopSheetOpen, setDesktopSheetOpen] = useState(false);
  const sheetOpen = androidUi ? focusSheetOpen : desktopSheetOpen;
  const setSheetOpen = (next: boolean) => {
    if (androidUi) setFocusSheetOpen?.(next);
    else setDesktopSheetOpen(next);
  };

  useEffect(() => {
    if (!activeFocus) {
      setDesktopSheetOpen(false);
    }
  }, [Boolean(activeFocus)]);

  useEffect(() => {
    if (!desktopSheetOpen || androidUi) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDesktopSheetOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [desktopSheetOpen, androidUi]);

  if (!activeFocus || !activeFocusItem) {
    if (activeBreak) {
      const timeLabel = activeBreak.completed ? "Done!" : formatClock(activeBreak.remainingSec);
      return renderInFocusPortal(
        <div
          className={`focus-bubble break-mode ${androidUi ? "is-mobile" : "is-desktop"}`}
          role="region"
          aria-label="Active Break Timer"
        >
          <span className="focus-bubble-trigger" style={{ cursor: "default" }}>
            <Coffee size={14} className="focus-bubble-break-icon" />
            <span className="focus-bubble-time">{timeLabel}</span>
          </span>
          <div className="focus-bubble-actions">
            {!activeBreak.completed && onToggleBreak && (
              <button
                type="button"
                className="focus-bubble-btn"
                aria-label={activeBreak.running ? "Pause break" : "Resume break"}
                onClick={onToggleBreak}
              >
                {activeBreak.running ? <Pause size={13} /> : <Play size={13} fill="currentColor" />}
              </button>
            )}
            {onExtendBreak && (
              <button
                type="button"
                className="focus-bubble-btn"
                aria-label="Extend break by 5 minutes"
                onClick={() => onExtendBreak(5)}
              >
                +5m
              </button>
            )}
            {onDismissBreak && (
              <button
                type="button"
                className="focus-bubble-btn"
                aria-label="End break"
                onClick={onDismissBreak}
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>
      );
    }

    if (breakPrompt && onStartBreak && onDismissBreakPrompt) {
      return renderInFocusPortal(
        <div
          className={`focus-bubble break-mode ${androidUi ? "is-mobile" : "is-desktop"}`}
          role="region"
          aria-label="Optional Break Prompt"
        >
          <span className="focus-bubble-trigger" style={{ cursor: "default" }}>
            <Coffee size={14} className="focus-bubble-break-icon" />
            <span className="focus-bubble-label">Break?</span>
          </span>
          <div className="focus-bubble-actions">
            {[5, 10].map((min) => (
              <button
                key={min}
                type="button"
                className={`focus-bubble-btn ${min === breakPrompt.suggestedMin ? "primary" : ""}`}
                onClick={() => onStartBreak(min)}
              >
                {min}m
              </button>
            ))}
            <button
              type="button"
              className="focus-bubble-btn"
              aria-label="Skip break"
              onClick={onDismissBreakPrompt}
            >
              <X size={13} />
            </button>
          </div>
        </div>
      );
    }

    return null;
  }

  const isTimeUp = Boolean(activeFocus.completedSoundPlayed && activeFocus.remainingSec === 0 && !activeFocus.isOvertime);
  const isWarning = activeFocus.isOvertime || isTimeUp;
  const isPaused = !activeFocus.running;
  const statusText = activeFocus.isOvertime
    ? activeFocus.running ? "OVERTIME" : "OT PAUSED"
    : isTimeUp
      ? "TIME UP"
      : activeFocus.running
        ? "FOCUSING"
        : "PAUSED";
  const toneClass = activeFocus.isOvertime ? "overtime" : isTimeUp ? "time-up" : "";
  const pauseActionLabel = activeFocus.running ? "Pause" : isTimeUp ? "Continue OT" : "Resume";

  const triggerPrimaryAction = () => {
    onStopAlarm?.();
    if (isTimeUp && handleContinueOvertime) {
      handleContinueOvertime();
      return;
    }
    if (onTogglePause) onTogglePause();
    else setActiveFocus((cur) => (cur ? toggleFocusPause(cur, Date.now()) : cur));
  };

  return renderInFocusPortal(
    <>
      <div
        className={`focus-bubble ${toneClass} ${androidUi ? "is-mobile" : "is-desktop"}`}
        role="region"
        aria-label="Active Focus Timer"
      >
        <button
          type="button"
          className="focus-bubble-trigger"
          aria-label={`Open focus controls for ${activeFocusItem.key} ${activeFocusItem.title}`}
          title={`${activeFocusItem.key} · ${activeFocusItem.title}`}
          onClick={() => {
            onStopAlarm?.();
            if (isTimeUp && onOpenFocusComplete) onOpenFocusComplete();
            else setSheetOpen(true);
          }}
        >
          <span className={`android-focus-dot ${toneClass} ${isPaused ? "paused" : ""}`} />
          <span className={`focus-bubble-time ${toneClass}`}>{formatFocusDisplay(activeFocus)}</span>
          {!androidUi && (
            <span className="focus-bubble-task">{activeFocusItem.key}</span>
          )}
          <ChevronUp size={13} className="focus-bubble-chevron" />
        </button>

        <button
          type="button"
          className={`focus-bubble-btn ${isTimeUp ? "time-up-cta" : ""}`}
          aria-label={pauseActionLabel}
          title={pauseActionLabel}
          onClick={triggerPrimaryAction}
        >
          {activeFocus.running ? <Pause size={13} /> : isTimeUp ? <Flame size={13} /> : <Play size={13} fill="currentColor" />}
        </button>
      </div>

      <FocusControlSheet
        open={sheetOpen}
        androidUi={androidUi}
        activeFocus={activeFocus}
        activeFocusItem={activeFocusItem}
        statusText={statusText}
        isWarning={isWarning}
        isTimeUp={isTimeUp}
        pauseActionLabel={pauseActionLabel}
        onClose={() => setSheetOpen(false)}
        onPrimaryAction={triggerPrimaryAction}
        onExtendFocus={handleExtendFocus}
        onHoldOrBlockFocus={handleHoldOrBlockFocus}
        onCompleteFocus={handleCompleteFocus}
        onStopFocus={handleStopFocus}
        onStopAlarm={onStopAlarm}
        setFocusSheetOpen={setFocusSheetOpen}
      />
    </>
  );
}
