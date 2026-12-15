
import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import { AtlasSelect } from "@atlas/theme/AtlasSelect";
import type { BoardTab, TaskPriority, TaskStatus, TesseraItem, VitalityState, WhiteboardDoc } from "@tessera/core";
import { buildStatusOptions, formatDueDateLabel, isItemOverdue, shiftLocalIsoDate } from "@tessera/core";
import { Bell, Calendar, Clock, PenTool } from "lucide-react";
import { useLocalDayKey } from "../hooks/useLocalDayKey";
import { createLocalId } from "../services/createLocalId";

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
  const [dateError, setDateError] = useState<string | null>(null);
  const [dateDraft, setDateDraft] = useState<string>(draft.dueDate ?? "");
  const ALERT_PRESETS = [0, 5, 10, 15, 30];
  const [customAlertMode, setCustomAlertMode] = useState<boolean>(
    () => draft.alertBeforeMin != null && !ALERT_PRESETS.includes(draft.alertBeforeMin)
  );
  const isComposingRef = useRef(false);
  const statusOptions = buildStatusOptions(boardTabs);
  const hasCurrentStatus = statusOptions.some((s) => s.key === draft.status);
  const tomorrowIso = shiftLocalIsoDate(todayIso, 1);
  const overdue = isItemOverdue(draft);
  const dueMeta = formatDueDateLabel(draft.dueDate, { completed: draft.status === "done" });
  const enforceFutureMin = isNewDraft || draft.status !== "done";

  useEffect(() => {
    setDateError(null);
    setDateDraft(draft.dueDate ?? "");
  }, [draft.id, draft.dueDate]);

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

  const applyDueDate = (nextDate: string | null) => {
    if (nextDate && enforceFutureMin && nextDate < todayIso) {
      setDateError("Due date cannot be in the past");
      setDateDraft(draft.dueDate ?? "");
      return;
    }
    setDateError(null);
    setDateDraft(nextDate ?? "");
    const clearCarried = nextDate === null || nextDate > todayIso || (nextDate === todayIso && draft.dueDate !== todayIso);
    patchDraft({
      dueDate: nextDate,
      ...(clearCarried ? { carriedFromDate: null } : {})
    });
  };

  return (
    <>
        <textarea
          ref={titleInputRef}
          rows={1}
          className="zen-title-input"
          value={draft.title}
          placeholder="Task title"
          onCompositionStart={() => {
            isComposingRef.current = true;
          }}
          onCompositionEnd={(e) => {
            isComposingRef.current = false;
            const raw = e.currentTarget.value;
            const cleaned = /[\r\n]/.test(raw) ? raw.replace(/[\r\n]+/g, " ") : raw;
            if (cleaned !== draft.title) {
              patchDraft({ title: cleaned });
            }
            const el = titleInputRef.current;
            if (el) {
              el.style.height = "auto";
              el.style.height = `${el.scrollHeight}px`;
            }
          }}
          onChange={(e) => {
            const raw = e.target.value;
            const composing = isComposingRef.current || Boolean((e.nativeEvent as InputEvent | undefined)?.isComposing);
            if (composing) {
              patchDraft({ title: raw });
              return;
            }
            patchDraft({ title: /[\r\n]/.test(raw) ? raw.replace(/[\r\n]+/g, " ") : raw });
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing && !isComposingRef.current) {
              e.preventDefault();
              e.currentTarget.blur();
            }
          }}
          style={{
            border: "none",
            background: "transparent",
            outline: "none",
            fontFamily: "var(--font-display)",
            fontSize: "var(--text-headline)",
            fontWeight: 600,
            lineHeight: 1.25,
            width: "100%",
            resize: "none",
            overflow: "hidden"
          }}
        />
        {/* Body / Checklist */}
        {draft.type === "checklist" ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {(draft.items ?? []).map((ci, idx) => (
              <div key={ci.id} style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <input
                  type="checkbox"
                  checked={ci.done}
                  onChange={() => {
                    const next = [...(draft.items ?? [])];
                    next[idx] = { ...ci, done: !ci.done };
                    patchDraft({ items: next });
                  }}
                />
                <input
                  type="text"
                  className="inline-field"
                  value={ci.text}
                  onChange={(e) => {
                    const next = [...(draft.items ?? [])];
                    next[idx] = { ...ci, text: e.target.value };
                    patchDraft({ items: next });
                  }}
                />
              </div>
            ))}
            <button
              type="button"
              className="pill-btn"
              onClick={() =>
                patchDraft({
                  items: [...(draft.items ?? []), { id: createLocalId("chk"), text: "New step", done: false }]
                })
              }
            >
              + Add Step
            </button>
          </div>
        ) : (
          <div className="zen-body-field">
            <label className="zen-body-label" htmlFor="zen-description">Description</label>
            <textarea
              id="zen-description"
              rows={8}
              className="inline-field zen-description"
              style={{ fontSize: "var(--doc-font-size)", lineHeight: 1.65, resize: "vertical" }}
              placeholder="Describe the task…"
              value={draft.body}
              onChange={(e) => patchDraft({ body: e.target.value })}
            />
          </div>
        )}

        {/* Decoupled Workflow Status & Knowledge Vitality */}
        <div className="zen-two-col">
          <div style={{ fontSize: "var(--text-meta)", color: "var(--text-secondary)", display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
            <span>Workflow Status</span>
            <AtlasSelect<TaskStatus>
              ariaLabel="Workflow Status"
              fullWidth
              className="status-select"
              dataS={draft.status}
              value={draft.status}
              onChange={(val) => patchDraft({ status: val })}
              options={[
                ...statusOptions.map((s) => ({ value: s.key as TaskStatus, label: s.label })),
                ...(hasCurrentStatus ? [] : [{ value: draft.status, label: draft.status }]),
              ]}
            />
          </div>
          <div style={{ fontSize: "var(--text-meta)", color: "var(--text-secondary)", display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
            <span>Knowledge Vitality</span>
            <AtlasSelect<VitalityState>
              ariaLabel="Knowledge Vitality"
              fullWidth
              className="select-pill"
              value={draft.vitality}
              onChange={(val) => patchDraft({ vitality: val })}
              options={[
                { value: "spark", label: "✦ Spark" },
                { value: "active", label: "● Active" },
                { value: "crystallized", label: "◆ Crystallized" },
                { value: "patina", label: "◌ Patina" },
              ]}
            />
          </div>
        </div>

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

          <div className="zen-due-row">
            <span className="zen-due-label">
              <Calendar size={12} />
              <span>Due:</span>
            </span>
            <div className="zen-due-controls">
              <button
                type="button"
                className={`ws-tab ${draft.dueDate === todayIso ? "active" : ""}`}
                style={{ fontSize: "var(--text-micro)", padding: "2px 8px" }}
                onClick={() => applyDueDate(todayIso)}
              >
                Today
              </button>
              <button
                type="button"
                className={`ws-tab ${draft.dueDate === tomorrowIso ? "active" : ""}`}
                style={{ fontSize: "var(--text-micro)", padding: "2px 8px" }}
                onClick={() => applyDueDate(tomorrowIso)}
              >
                Tomorrow
              </button>
              <input
                type="date"
                aria-label="Due date"
                min={enforceFutureMin ? todayIso : undefined}
                className={`inline-field zen-due-input ${overdue ? "overdue" : ""}`}
                value={dateDraft}
                onChange={(e) => {
                  const next = e.target.value;
                  setDateDraft(next);
                  if (!next || !enforceFutureMin || next >= todayIso) applyDueDate(next || null);
                }}
                onBlur={() => {
                  if (dateDraft && enforceFutureMin && dateDraft < todayIso) {
                    setDateError("Due date cannot be in the past");
                    setDateDraft(draft.dueDate ?? "");
                  }
                }}
              />
              {draft.dueDate && (
                <button
                  type="button"
                  className="tab-del-x"
                  title="Clear due date"
                  aria-label="Clear due date"
                  onClick={() => applyDueDate(null)}
                >
                  ✕
                </button>
              )}
              {overdue && (
                <span className="due-badge overdue">{dueMeta.label}</span>
              )}
              {dateError && (
                <span className="zen-title-error" role="alert">{dateError}</span>
              )}
            </div>
          </div>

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
