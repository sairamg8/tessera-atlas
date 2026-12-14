
import type { Dispatch, RefObject, SetStateAction } from "react";
import { AtlasSelect } from "@atlas/theme/AtlasSelect";
import type { BoardTab, TaskPriority, TaskStatus, TesseraItem, VitalityState, WhiteboardDoc } from "@tessera/core";
import { buildStatusOptions, formatDueDateLabel, isItemOverdue, shiftLocalIsoDate, toLocalIsoDate } from "@tessera/core";
import { Calendar, PenTool } from "lucide-react";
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
  titleInputRef: RefObject<HTMLInputElement | null>;
  patchDraft: (patch: Partial<TesseraItem>) => void;
  onCommitForWhiteboard: () => Promise<TesseraItem | null>;
  onOpenLinkedWhiteboard: (item: TesseraItem) => void;
}

export function ZenSheetFields({
  draft, isNewDraft, dirty, customMinMode, setCustomMinMode,
  linkedBoards, boardTabs, titleInputRef, patchDraft,
  onCommitForWhiteboard, onOpenLinkedWhiteboard
}: ZenSheetFieldsProps) {
  const statusOptions = buildStatusOptions(boardTabs);
  const hasCurrentStatus = statusOptions.some((s) => s.key === draft.status);

  return (
    <>
        <input
          ref={titleInputRef}
          type="text"
          className="zen-title-input"
          value={draft.title}
          placeholder="Task title"
          onChange={(e) => {
            patchDraft({ title: e.target.value });
          }}
          style={{ border: "none", background: "transparent", outline: "none", fontFamily: "var(--font-display)", fontSize: "var(--text-headline)", fontWeight: 600 }}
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
              {(() => {
                const todayIso = toLocalIsoDate(Date.now());
                const tomorrowIso = shiftLocalIsoDate(todayIso, 1);
                const overdue = isItemOverdue(draft);
                const dueMeta = formatDueDateLabel(draft.dueDate);
                return (
                  <>
                    <button
                      type="button"
                      className={`ws-tab ${draft.dueDate === todayIso ? "active" : ""}`}
                      style={{ fontSize: "var(--text-micro)", padding: "2px 8px" }}
                      onClick={() => patchDraft({ dueDate: todayIso })}
                    >
                      Today
                    </button>
                    <button
                      type="button"
                      className={`ws-tab ${draft.dueDate === tomorrowIso ? "active" : ""}`}
                      style={{ fontSize: "var(--text-micro)", padding: "2px 8px" }}
                      onClick={() => patchDraft({ dueDate: tomorrowIso })}
                    >
                      Tomorrow
                    </button>
                    <input
                      type="date"
                      aria-label="Due date"
                      className={`inline-field zen-due-input ${overdue ? "overdue" : ""}`}
                      value={draft.dueDate ?? ""}
                      onChange={(e) => patchDraft({ dueDate: e.target.value || null })}
                    />
                    {draft.dueDate && (
                      <button
                        type="button"
                        className="tab-del-x"
                        title="Clear due date"
                        aria-label="Clear due date"
                        onClick={() => patchDraft({ dueDate: null })}
                      >
                        ✕
                      </button>
                    )}
                    {overdue && (
                      <span className="due-badge overdue">{dueMeta.label}</span>
                    )}
                  </>
                );
              })()}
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
