import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import type { ActiveBreakState, ActiveFocusState, TesseraItem } from "@tessera/core";
import { formatClock, formatFocusDisplay, toggleFocusPause } from "@tessera/core";
import { Check, ChevronUp, Coffee, Maximize2, Minimize2, Pause, Play, X } from "lucide-react";
import type { BreakPromptState } from "../hooks/useBreakTimer";
import { useSheetSwipeDismiss } from "../hooks/useSheetSwipeDismiss";

interface FocusBarProps {
  activeFocus: ActiveFocusState | null;
  activeFocusItem: TesseraItem | null;
  setActiveFocus: Dispatch<SetStateAction<ActiveFocusState | null>>;
  onTogglePause?: () => void;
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

export function FocusBar({
  activeFocus, activeFocusItem, setActiveFocus, onTogglePause, handleHoldOrBlockFocus,
  handleCompleteFocus, handleExtendFocus, handleStopFocus,
  activeBreak = null, breakPrompt = null,
  onStartBreak, onToggleBreak, onExtendBreak, onDismissBreak, onDismissBreakPrompt,
  onStopAlarm, onOpenFocusComplete,
  androidUi = false, focusSheetOpen = false, setFocusSheetOpen
}: FocusBarProps) {
  const [minimized, setMinimized] = useState(false);
  const { sheetRef: focusSheetRef, sheetSwipeHandlers: focusSheetSwipeHandlers } = useSheetSwipeDismiss({
    onDismiss: () => setFocusSheetOpen?.(false)
  });

  const isTimeUpCheck = Boolean(activeFocus?.completedSoundPlayed && activeFocus.remainingSec === 0 && !activeFocus.isOvertime);
  useEffect(() => {
    if (!activeFocus || isTimeUpCheck) setMinimized(false);
  }, [Boolean(activeFocus), isTimeUpCheck]);

  if (!activeFocus || !activeFocusItem) {
    if (activeBreak) {
      const timeLabel = activeBreak.completed ? "Done!" : formatClock(activeBreak.remainingSec);
      const statusLabel = activeBreak.completed ? "BREAK DONE" : activeBreak.running ? "BREAK" : "PAUSED";
      if (androidUi) {
        return (
          <div className="android-focus-mini break-mode" role="region" aria-label="Active Break Timer">
            <div className="android-focus-mini-trigger" style={{ cursor: "default" }}>
              <span className={`android-focus-dot break-dot ${!activeBreak.running ? "paused" : ""}`} />
              <span className="android-focus-mini-text">
                <span className="android-focus-mini-title">
                  <Coffee size={13} style={{ verticalAlign: "-2px", marginRight: 5 }} />
                  {activeBreak.label}
                </span>
                <span className="android-focus-mini-sub">
                  <span className="android-focus-mini-time">{timeLabel}</span>
                  <span className="android-focus-mini-hint">· {statusLabel}</span>
                </span>
              </span>
            </div>
            <div className="android-focus-mini-actions">
              {!activeBreak.completed && onToggleBreak && (
                <button
                  type="button"
                  className="android-focus-mini-btn"
                  aria-label={activeBreak.running ? "Pause break" : "Resume break"}
                  onClick={onToggleBreak}
                >
                  {activeBreak.running ? <Pause size={16} /> : <Play size={16} />}
                </button>
              )}
              {onExtendBreak && (
                <button
                  type="button"
                  className="android-focus-mini-btn"
                  aria-label="Extend break by 5 minutes"
                  onClick={() => onExtendBreak(5)}
                >
                  <span style={{ fontSize: "var(--text-micro)", fontWeight: 700 }}>+5m</span>
                </button>
              )}
              {onDismissBreak && (
                <button
                  type="button"
                  className="android-focus-mini-btn"
                  aria-label="End break"
                  onClick={onDismissBreak}
                >
                  <X size={16} />
                </button>
              )}
            </div>
          </div>
        );
      }

      return (
        <div className="active-focus-pill break-mode" role="region" aria-label="Active Break Timer">
          <div className="focus-pill-info">
            <Coffee size={15} style={{ color: "var(--crystal)", flexShrink: 0 }} />
            <span className="focus-pill-title">{activeBreak.label}</span>
            <span className="focus-pill-time" style={{ fontFamily: "var(--font-mono)", fontWeight: 700, color: "var(--crystal)" }}>
              {timeLabel}
            </span>
          </div>
          <div className="focus-pill-actions">
            {!activeBreak.completed && onToggleBreak && (
              <button type="button" className="pill-btn" onClick={onToggleBreak}>
                {activeBreak.running ? "Pause" : "Resume"}
              </button>
            )}
            {onExtendBreak && (
              <button type="button" className="pill-btn" onClick={() => onExtendBreak(5)}>
                +5m
              </button>
            )}
            {onDismissBreak && (
              <button type="button" className="primary-btn" style={{ padding: "4px 10px" }} onClick={onDismissBreak}>
                {activeBreak.completed ? "Ready" : "End Break"}
              </button>
            )}
          </div>
        </div>
      );
    }

    if (breakPrompt && onStartBreak && onDismissBreakPrompt) {
      if (androidUi) {
        return (
          <div className="android-focus-mini break-prompt-mode" role="region" aria-label="Optional Break Prompt">
            <div className="android-focus-mini-trigger" style={{ cursor: "default" }}>
              <span className="android-focus-dot break-dot" />
              <span className="android-focus-mini-text">
                <span className="android-focus-mini-title">
                  {breakPrompt.taskKey} done · Take a break?
                </span>
                <span className="android-focus-mini-sub">
                  <span className="android-focus-mini-hint">Optional FlexPomo recharge</span>
                </span>
              </span>
            </div>
            <div className="android-focus-mini-actions">
              {[5, 10].map((min) => (
                <button
                  key={min}
                  type="button"
                  className={`android-focus-mini-btn ${min === breakPrompt.suggestedMin ? "primary" : ""}`}
                  onClick={() => onStartBreak(min)}
                >
                  <span style={{ fontSize: "var(--text-micro)", fontWeight: 700 }}>{min}m</span>
                </button>
              ))}
              <button
                type="button"
                className="android-focus-mini-btn"
                aria-label="Skip break"
                onClick={onDismissBreakPrompt}
              >
                <X size={15} />
              </button>
            </div>
          </div>
        );
      }

      return (
        <div className="active-focus-pill break-mode" role="region" aria-label="Optional Break Prompt">
          <div className="focus-pill-info">
            <Coffee size={15} style={{ color: "var(--crystal)", flexShrink: 0 }} />
            <span className="focus-pill-title">
              ✓ {breakPrompt.taskKey} done · Optional recharge break?
            </span>
          </div>
          <div className="focus-pill-actions">
            {[5, 10, 15].map((min) => (
              <button
                key={min}
                type="button"
                className={min === breakPrompt.suggestedMin ? "primary-btn" : "pill-btn"}
                style={min === breakPrompt.suggestedMin ? { padding: "4px 10px" } : undefined}
                onClick={() => onStartBreak(min)}
              >
                {min}m break
              </button>
            ))}
            <button type="button" className="pill-btn" onClick={onDismissBreakPrompt} title="Skip break">
              Skip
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
  const pauseActionLabel = activeFocus.running
    ? "Pause"
    : isTimeUp
      ? "Continue OT"
      : "Resume";

  if (androidUi) {
    const closeSheet = () => setFocusSheetOpen?.(false);
    const statusText = activeFocus.isOvertime
      ? "OVERTIME"
      : activeFocus.running
        ? "FOCUSING"
        : isTimeUp
          ? "TIME UP"
          : "PAUSED";
    const toneClass = activeFocus.isOvertime ? "overtime" : isTimeUp ? "time-up" : "";

    if (minimized) {
      return (
        <button
          type="button"
          className={`android-focus-mini is-minimized ${toneClass}`}
          aria-label={`Expand active focus timer for ${activeFocusItem.key}`}
          onClick={() => setMinimized(false)}
        >
          <span className={`android-focus-dot ${toneClass} ${isPaused ? "paused" : ""}`} />
          <span className={`android-focus-mini-time ${toneClass}`}>{formatFocusDisplay(activeFocus)}</span>
          <Maximize2 size={13} style={{ color: "var(--text-muted)" }} />
        </button>
      );
    }

    return (
      <>
        <div
          className={`android-focus-mini ${toneClass}`}
          role="region"
          aria-label="Active Focus Session"
        >
          <button
            type="button"
            className="android-focus-mini-trigger"
            aria-label={`Open focus controls for ${activeFocusItem.key} ${activeFocusItem.title}`}
            onClick={() => {
              onStopAlarm?.();
              if (isTimeUp && onOpenFocusComplete) onOpenFocusComplete();
              else setFocusSheetOpen?.(true);
            }}
          >
            <span className={`android-focus-dot ${toneClass} ${isPaused ? "paused" : ""}`} />
            <span className="android-focus-mini-text">
              <span className="android-focus-mini-title">
                {activeFocusItem.key} · {activeFocusItem.title}
              </span>
              <span className="android-focus-mini-sub">
                <span className={`android-focus-mini-time ${toneClass}`}>
                  {formatFocusDisplay(activeFocus)}
                </span>
                <span className="android-focus-mini-hint">· {statusText}</span>
                <ChevronUp size={13} className="android-focus-mini-chevron" />
              </span>
            </span>
          </button>

          <div className="android-focus-mini-actions">
            <button
              type="button"
              className={`android-focus-mini-btn ${isTimeUp ? "time-up-cta" : ""}`}
              aria-label={pauseActionLabel}
              title={pauseActionLabel}
              onClick={() => (onTogglePause ? onTogglePause() : setActiveFocus((cur) => (cur ? toggleFocusPause(cur, Date.now()) : cur)))}
            >
              {activeFocus.running ? <Pause size={16} /> : <Play size={16} />}
              {isTimeUp && <span className="android-focus-ot-tag">OT</span>}
            </button>
            <button
              type="button"
              className="android-focus-mini-btn primary"
              aria-label="Complete active focus task"
              title="Complete task"
              onClick={() => {
                onStopAlarm?.();
                closeSheet();
                handleCompleteFocus();
              }}
            >
              <Check size={16} />
            </button>
            <button
              type="button"
              className="android-focus-mini-btn"
              aria-label="Minimize focus bar"
              title="Minimize"
              onClick={() => setMinimized(true)}
            >
              <Minimize2 size={15} />
            </button>
          </div>
        </div>

        {focusSheetOpen && (
          <div
            className="android-sheet-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Focus Controls"
            onClick={closeSheet}
          >
            <div
              ref={focusSheetRef}
              className="android-sheet-panel android-focus-sheet"
              onClick={(e) => e.stopPropagation()}
              {...focusSheetSwipeHandlers}
            >
              <div className="android-sheet-handle" aria-hidden="true" />
              <div className="android-focus-sheet-hero">
                <span className={`android-focus-badge ${isWarning ? "overtime" : ""}`}>
                  {statusText}
                </span>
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
                  className="pill-btn android-focus-action-btn"
                  onClick={() => (onTogglePause ? onTogglePause() : setActiveFocus((cur) => (cur ? toggleFocusPause(cur, Date.now()) : cur)))}
                >
                  {pauseActionLabel}
                </button>
                <button
                  type="button"
                  className="pill-btn android-focus-action-btn"
                  disabled={activeFocusItem.estimatedMin >= 480}
                  title={activeFocusItem.estimatedMin >= 480 ? "Task estimate is at the 480m limit" : "Increase the timer and task estimate"}
                  onClick={handleExtendFocus}
                >
                  Extend
                </button>
                <button
                  type="button"
                  className="pill-btn android-focus-action-btn"
                  style={{ color: "var(--spark)" }}
                  onClick={() => {
                    closeSheet();
                    handleHoldOrBlockFocus("on_hold");
                  }}
                >
                  Hold
                </button>
                <button
                  type="button"
                  className="pill-btn android-focus-action-btn"
                  style={{ color: "var(--danger)" }}
                  onClick={() => {
                    closeSheet();
                    handleHoldOrBlockFocus("blocked");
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
                    closeSheet();
                    handleCompleteFocus();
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
                    closeSheet();
                    handleStopFocus();
                  }}
                >
                  <X size={16} />
                  <span>Stop</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </>
    );
  }

  if (minimized) {
    return (
      <button
        type="button"
        className={`active-focus-pill is-minimized ${activeFocus.isOvertime ? "overtime" : ""} ${isTimeUp ? "time-up" : ""}`}
        aria-label={`Expand active focus timer for ${activeFocusItem.key}`}
        title={`Expand ${activeFocusItem.key} · ${activeFocusItem.title}`}
        onClick={() => setMinimized(false)}
      >
        <span
          style={{
            width: 8,
            height: 8,
            borderRadius: "50%",
            flexShrink: 0,
            background: activeFocus.isOvertime ? "var(--spark)" : "var(--crystal)"
          }}
        />
        <span
          className="focus-pill-time"
          style={{
            fontFamily: "var(--font-mono)",
            fontWeight: 700,
            color: activeFocus.isOvertime ? "var(--spark)" : "var(--crystal)"
          }}
        >
          {formatFocusDisplay(activeFocus)}
        </span>
        <Maximize2 size={13} style={{ color: "var(--text-muted)" }} />
      </button>
    );
  }

  return (
    <>
        {/* Active focus controls: extend estimate, pause, hold, block, complete, or stop */}
          <div className={`active-focus-pill ${activeFocus.isOvertime ? "overtime" : ""} ${isTimeUp ? "time-up" : ""}`}>
            <div
              className="focus-pill-info"
              style={isTimeUp && onOpenFocusComplete ? { cursor: "pointer" } : undefined}
              onClick={
                isTimeUp && onOpenFocusComplete
                  ? () => {
                      onStopAlarm?.();
                      onOpenFocusComplete();
                    }
                  : undefined
              }
              title={isTimeUp ? "Open Focus Complete options" : undefined}
            >
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: "50%",
                  flexShrink: 0,
                  background: activeFocus.isOvertime ? "var(--spark)" : "var(--crystal)"
                }}
              />
              <span className="focus-pill-title">
                {activeFocusItem.key} · {activeFocusItem.title}
              </span>
              <span
                className="focus-pill-time"
                style={{
                  fontFamily: "var(--font-mono)",
                  fontWeight: 700,
                  color: activeFocus.isOvertime ? "var(--spark)" : "var(--crystal)"
                }}
              >
                {formatFocusDisplay(activeFocus)}
              </span>
            </div>
            <div className="focus-pill-actions">
              <button
                type="button"
                className="pill-btn"
                disabled={activeFocusItem.estimatedMin >= 480}
                title={activeFocusItem.estimatedMin >= 480 ? "Task estimate is at the 480m limit" : "Increase the timer and task estimate"}
                onClick={handleExtendFocus}
              >
                Extend
              </button>
              <button
                type="button"
                className="pill-btn"
                onClick={() => (onTogglePause ? onTogglePause() : setActiveFocus((cur) => (cur ? toggleFocusPause(cur, Date.now()) : cur)))}
              >
                {pauseActionLabel}
              </button>
              <button
                type="button"
                className="pill-btn"
                style={{ color: "var(--spark)" }}
                onClick={() => handleHoldOrBlockFocus("on_hold")}
                title="Pause timer and put task On Hold"
              >
                Hold
              </button>
              <button
                type="button"
                className="pill-btn"
                style={{ color: "var(--danger)" }}
                onClick={() => handleHoldOrBlockFocus("blocked")}
                title="Pause timer and mark task Blocked"
              >
                Blocked
              </button>
              <button
                type="button"
                className="primary-btn"
                style={{ padding: "4px 10px" }}
                onClick={() => {
                  onStopAlarm?.();
                  handleCompleteFocus();
                }}
                title="Complete task and log this focus session when it has run for at least 15 seconds"
              >
                Complete
              </button>
              <button type="button" className="pill-btn" onClick={handleStopFocus} title="Stop Focus & log partial time">
                ✕
              </button>
              <button
                type="button"
                className="pill-btn"
                aria-label="Minimize focus bar"
                title="Minimize"
                onClick={() => setMinimized(true)}
              >
                <Minimize2 size={13} />
              </button>
            </div>
          </div>
    </>
  );
}
