import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";

import { AtlasSelect } from "@atlas/theme/AtlasSelect";
import type { BoardTab, TaskPriority, TesseraItem, WhiteboardDoc } from "@tessera/core";
import { Bell, Clock, PenTool } from "lucide-react";
import { useLocalDayKey } from "../hooks/useLocalDayKey";
import { ZenDueDateRow } from "./ZenDueDateRow";
import { ZenBodyField, ZenStatusVitality, ZenTitleInput } from "./ZenSheetFieldParts";

export const DURATION_OPTIONS = [15, 25, 45, 60, 90];

interface ZenSheetFieldsProps {
  draft: TesseraItem;
  isNewDraft: boolean;
  dirty: boolean;
  customMinMode: boolean;
  setCustomMinMode: Dispatch<SetStateAction<boolean>>;
  linkedBoards: WhiteboardDoc[];
  boardTabs?: BoardTab[];
  titleInputRef: RefObject<HTMLTextAreaElement | null>;
  patchDraft: (patch: Partial<TesseraItem>) => void;
  onCommitForWhiteboard: () => Promise<TesseraItem | null>;
  onOpenLinkedWhiteboard: (item: TesseraItem) => void;
}

export function ZenSheetFields({
  draft, isNewDraft, dirty, customMinMode, setCustomMinMode,
  linkedBoards, boardTabs, titleInputRef, patchDraft,
  onCommitForWhiteboard, onOpenLinkedWhiteboard
}: ZenSheetFieldsProps) {
  const todayIso = useLocalDayKey();
  const ALERT_PRESETS = [0, 5, 10, 15, 30];
  const [customAlertMode, setCustomAlertMode] = useState<boolean>(
    () => draft.alertBeforeMin != null && !ALERT_PRESETS.includes(draft.alertBeforeMin)
  );
  const isComposingRef = useRef(false);

  useEffect(() => {
    setCustomAlertMode(draft.alertBeforeMin != null && !ALERT_PRESETS.includes(draft.alertBeforeMin));
  }, [draft.id]);

  useLayoutEffect(() => {
    if (isComposingRef.current) return;
    const el = titleInputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [draft.id, draft.title, titleInputRef]);

  return (
    <>
        <ZenTitleInput draft={draft} patchDraft={patchDraft} titleInputRef={titleInputRef} isComposingRef={isComposingRef} />
        <ZenBodyField draft={draft} patchDraft={patchDraft} />
        <ZenStatusVitality draft={draft} patchDraft={patchDraft} boardTabs={boardTabs} />

        {/* Clean FlexPomo Focus Strip: Priority + Duration Dropdown + Custom + Focus */}
        <div className="zen-focus-strip" style={{ padding: 10, borderRadius: 12, background: "var(--surface-2)", display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: "var(--text-meta)" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span>Priority:</span>
              <AtlasSelect<TaskPriority>
                ariaLabel="Priority"
                className="select-pill"
                value={draft.priority}
                onChange={(val) => patchDraft({ priority: val })}
                options={[
                  { value: "critical", label: "🔥 P0 Critical" },
                  { value: "high", label: "🔴 P1 High" },
                  { value: "medium", label: "🟡 P2 Normal" },
                  { value: "low", label: "🟢 P3 Low" },
                ]}
              />
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span>Duration:</span>
              <AtlasSelect
                ariaLabel="Duration"
                align="right"
                className="select-pill"
                value={customMinMode ? "custom" : String(draft.estimatedMin)}
                onChange={(val) => {
                  if (val === "custom") {
                    setCustomMinMode(true);
                  } else {
                    setCustomMinMode(false);
                    patchDraft({ estimatedMin: Number(val) });
                  }
                }}
                options={[
                  ...DURATION_OPTIONS.map((m) => ({ value: String(m), label: `${m}m` })),
                  { value: "custom", label: "Custom…" },
                ]}
              />
              {customMinMode && (
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={480}
                  className="inline-field"
                  style={{ width: 60 }}
                  value={draft.estimatedMin || ""}
                  onChange={(e) => {
                    const v = e.target.value;
                    patchDraft({ estimatedMin: v === "" ? 0 : Math.min(480, Math.max(0, parseInt(v, 10) || 0)) });
                  }}
                  onBlur={() => patchDraft({ estimatedMin: Math.min(480, Math.max(1, draft.estimatedMin || 25)) })}
                />
              )}
            </div>
          </div>

          <ZenDueDateRow draft={draft} isNewDraft={isNewDraft} patchDraft={patchDraft} />

          <div className="zen-due-row">
            <span className="zen-due-label">
              <Clock size={12} />
              <span>Time:</span>
            </span>
            <div className="zen-due-controls" style={{ flexWrap: "wrap" }}>
              <input
                type="time"
                aria-label="Due time"
                className="inline-field zen-due-input"
                value={draft.dueTime ?? ""}
                onChange={(e) => {
                  const nextTime = e.target.value || null;
                  if (!nextTime) setCustomAlertMode(false);
                  patchDraft({
                    dueTime: nextTime,
                    ...(nextTime && !draft.dueDate ? { dueDate: todayIso } : {}),
                    ...(!nextTime ? { alertBeforeMin: null } : {})
                  });
                }}
              />
              {draft.dueTime && (
                <button
                  type="button"
                  className="tab-del-x"
                  title="Clear time"
                  aria-label="Clear time"
                  onClick={() => {
                    setCustomAlertMode(false);
                    patchDraft({ dueTime: null, alertBeforeMin: null });
                  }}
                >
                  ✕
                </button>
              )}
              {draft.dueTime && (
                <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <Bell size={12} style={{ color: "var(--text-muted)" }} />
                  <AtlasSelect
                    ariaLabel="Alert before time"
                    size="sm"
                    value={
                      draft.alertBeforeMin == null
                        ? "none"
                        : customAlertMode || !ALERT_PRESETS.includes(draft.alertBeforeMin)
                        ? "custom"
                        : String(draft.alertBeforeMin)
                    }
                    onChange={(val) => {
                      if (val === "none") {
                        setCustomAlertMode(false);
                        patchDraft({ alertBeforeMin: null });
                      } else if (val === "custom") {
                        setCustomAlertMode(true);
                        if (draft.alertBeforeMin == null) patchDraft({ alertBeforeMin: 15 });
                      } else {
                        setCustomAlertMode(false);
                        patchDraft({ alertBeforeMin: Number(val) });
                      }
                      if (val !== "none" && typeof Notification !== "undefined" && Notification.permission === "default") {
                        void Notification.requestPermission().catch(() => {});
                      }
                    }}
                    options={[
                      { value: "none", label: "No alert" },
                      { value: "0", label: "At time" },
                      { value: "5", label: "5m before" },
                      { value: "10", label: "10m before" },
                      { value: "15", label: "15m before" },
                      { value: "30", label: "30m before" },
                      { value: "custom", label: "Custom…" },
                    ]}
                  />
                  {customAlertMode && draft.alertBeforeMin != null && (
                    <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: "var(--text-meta)" }}>
                      <input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={1440}
                        className="inline-field"
                        style={{ width: 58 }}
                        value={draft.alertBeforeMin}
                        onChange={(e) => {
                          const v = parseInt(e.target.value, 10);
                          patchDraft({ alertBeforeMin: Number.isFinite(v) ? Math.min(1440, Math.max(0, v)) : 0 });
                        }}
                      />
                      <span>m before</span>
                    </label>
                  )}
                </div>
              )}
            </div>
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              className="pill-btn"
              style={{ fontSize: "var(--text-meta)" }}
              onClick={() => {
                void (async () => {
                  const target = isNewDraft || dirty ? await onCommitForWhiteboard() : draft;
                  if (!target) return;
                  onOpenLinkedWhiteboard(target);
                })();
              }}
            >
              <PenTool size={12} />
              <span>{linkedBoards.length ? `Whiteboards (${linkedBoards.length})` : "+ Linked Whiteboard"}</span>
            </button>
          </div>
        </div>



    </>
  );
}
