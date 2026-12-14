import { createPortal } from "react-dom";
import { BellOff, Check, Clock, Flame, PauseCircle, Play, X } from "lucide-react";
import type { ActiveFocusState, TesseraItem } from "@tessera/core";
import { computeFocusQualityScore } from "@tessera/core";

interface FocusCompleteModalProps {
  open: boolean;
  activeFocus: ActiveFocusState | null;
  item: TesseraItem | null;
  upNextItems: TesseraItem[];
  alarmRinging: boolean;
  alarmRemainingSec: number;
  onStopAlarm: () => void;
  onCompleteTask: () => void;
  onQuickExtend: (minutes: number) => void;
  onContinueOvertime: () => void;
  onLogAndHold: () => void;
  onSwitchToTask: (nextItem: TesseraItem) => void;
  onDismiss: () => void;
}

export function FocusCompleteModal({
  open,
  activeFocus,
  item,
  upNextItems,
  alarmRinging,
  alarmRemainingSec,
  onStopAlarm,
  onCompleteTask,
  onQuickExtend,
  onContinueOvertime,
  onLogAndHold,
  onSwitchToTask,
  onDismiss
}: FocusCompleteModalProps) {
  if (!open || !activeFocus || !item) return null;

  const focusedMin = Math.max(1, Math.round(activeFocus.activeElapsedSec / 60));
  const plannedMin = Math.max(1, Math.round(activeFocus.plannedSec / 60));
  const pauses = activeFocus.interruptions.length;
  const estFqs = computeFocusQualityScore(
    activeFocus.plannedSec,
    activeFocus.activeElapsedSec,
    activeFocus.interruptions
  );
  const maxExtend = Math.max(0, 480 - Math.max(1, item.estimatedMin || 25));

  const modal = (
    <div
      className="modal-backdrop focus-complete-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Focus Block Complete"
      onClick={() => {
        onStopAlarm();
        onDismiss();
      }}
    >
      <div className="modal-card focus-complete-card" onClick={(e) => e.stopPropagation()}>
        <div className="focus-complete-header">
          <span className="focus-complete-badge">
            <Clock size={12} />
            <span>Focus Block Complete</span>
          </span>
          <button
            type="button"
            className="icon-btn"
            aria-label="Dismiss completion dialog and stop alarm"
            onClick={() => {
              onStopAlarm();
              onDismiss();
            }}
          >
            <X size={16} />
          </button>
        </div>

        {alarmRinging && (
          <button
            type="button"
            className="focus-alarm-ringing-bar"
            onClick={onStopAlarm}
          >
            <span className="focus-alarm-pulse-dot" aria-hidden="true" />
            <BellOff size={15} />
            <span>
              Alarm ringing{alarmRemainingSec > 0 ? ` (${alarmRemainingSec}s)` : ""} · Click to silence
            </span>
          </button>
        )}

        <div className="focus-complete-hero">
          <div className="focus-complete-task-meta">
            <span className="key-badge">{item.key}</span>
            <span className="focus-complete-title">{item.title}</span>
          </div>
          <div className="focus-complete-stats">
            <span className="key-badge">{focusedMin}m / {plannedMin}m focused</span>
            <span className="key-badge">{pauses} {pauses === 1 ? "pause" : "pauses"}</span>
            <span className="vitality-pill crystallized">FQS {estFqs}/100</span>
          </div>
        </div>

        <button
          type="button"
          className="primary-btn focus-complete-primary"
          onClick={() => {
            onStopAlarm();
            onCompleteTask();
          }}
        >
          <Check size={16} />
          <span>Complete Task &amp; Offer Break</span>
        </button>

        {maxExtend >= 1 && (
          <div className="focus-complete-extend-block">
            <span className="focus-complete-section-lbl">Need more time on {item.key}?</span>
            <div className="focus-complete-extend-row">
              {[5, 15, 30]
                .filter((m) => m <= maxExtend)
                .map((minutes) => (
                  <button
                    key={minutes}
                    type="button"
                    className="pill-btn focus-complete-extend-btn"
                    onClick={() => {
                      onStopAlarm();
                      onQuickExtend(minutes);
                    }}
                  >
                    +{minutes}m
                  </button>
                ))}
            </div>
          </div>
        )}

        <div className="focus-complete-secondary-row">
          <button
            type="button"
            className="pill-btn focus-complete-secondary-btn"
            onClick={() => {
              onStopAlarm();
              onContinueOvertime();
            }}
          >
            <Flame size={14} style={{ color: "var(--spark)" }} />
            <span>Keep Going (OT)</span>
          </button>
          <button
            type="button"
            className="pill-btn focus-complete-secondary-btn"
            onClick={() => {
              onStopAlarm();
              onLogAndHold();
            }}
          >
            <PauseCircle size={14} />
            <span>Log &amp; Hold</span>
          </button>
        </div>

        {upNextItems.length > 0 && (
          <div className="focus-complete-upnext">
            <span className="focus-complete-section-lbl">Or log +{focusedMin}m &amp; switch to next Today task</span>
            <div className="focus-complete-upnext-list">
              {upNextItems.slice(0, 3).map((nextItem) => (
                <button
                  key={nextItem.id}
                  type="button"
                  className="focus-complete-upnext-item"
                  onClick={() => {
                    onStopAlarm();
                    onSwitchToTask(nextItem);
                  }}
                >
                  <span className="key-badge">{nextItem.key}</span>
                  <span className="focus-complete-upnext-title">{nextItem.title}</span>
                  <span className="focus-complete-upnext-cta">
                    <Play size={12} /> {nextItem.estimatedMin || 25}m
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );

  if (typeof document === "undefined") return modal;
  const host = document.querySelector<HTMLElement>(".atlas-focus-portal-host");
  if (host) return createPortal(modal, host);
  return createPortal(
    <div className="atlas-scope-tessera" style={{ display: "contents" }}>
      {modal}
    </div>,
    document.body
  );
}
