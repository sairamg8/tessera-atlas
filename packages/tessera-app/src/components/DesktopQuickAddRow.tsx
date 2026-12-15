import { useEffect, useState } from "react";
import { PRIORITY_FOLDERS, type CardType, type TaskPriority, type TaskStatus, type Workspace } from "@tessera/core";
import { AutoStartTogglePill } from "./AutoStartTogglePill";

interface DesktopQuickAddRowProps {
  isAllWs: boolean;
  workspaces: Workspace[];
  newWsId: string;
  setNewWsId: (id: string) => void;
  newTitle: string;
  setNewTitle: (title: string) => void;
  newPriority: TaskPriority;
  setNewPriority: (priority: TaskPriority) => void;
  newStatus: TaskStatus;
  setNewStatus: (status: TaskStatus) => void;
  newType: CardType;
  setNewType: (type: CardType) => void;
  newEstMin: number;
  setNewEstMin: (minutes: number) => void;
  newDueDate: string;
  setNewDueDate: (iso: string) => void;
  todayIso: string;
  newTags: string;
  setNewTags: (tags: string) => void;
  autoStart: boolean;
  hasActiveFocus: boolean;
  onToggleAutoStart: () => void;
  statusOptions: Array<{ key: string; label: string }>;
  submitInline: () => void;
}

export function DesktopQuickAddRow(props: DesktopQuickAddRowProps) {
  const {
    isAllWs, workspaces, newWsId, setNewWsId, newTitle, setNewTitle,
    newPriority, setNewPriority, newStatus, setNewStatus, newType, setNewType,
    newEstMin, setNewEstMin, newDueDate, setNewDueDate, todayIso, newTags, setNewTags,
    autoStart, hasActiveFocus, onToggleAutoStart, statusOptions, submitInline
  } = props;
  const safeDue = newDueDate >= todayIso ? newDueDate : todayIso;
  const [dueDraft, setDueDraft] = useState(safeDue);
  useEffect(() => {
    setDueDraft(safeDue);
  }, [safeDue]);
  return (
              <tr className="jira-inline-row">
                <td><span className="key-badge">NEW</span></td>
                {isAllWs && (
                  <td>
                    <select aria-label="Quick-add workspace" className="select-pill" value={newWsId} onChange={(e) => setNewWsId(e.target.value)}>
                      {workspaces.filter((w) => !w.deletedAt).map((w) => (
                        <option key={w.id} value={w.id}>{w.icon} {w.name}</option>
                      ))}
                    </select>
                  </td>
                )}
                <td>
                  <div style={{ display: "flex", gap: 6, minWidth: 180 }}>
                    <input
                      type="text"
                      maxLength={240}
                      className="inline-field"
                      style={{ minWidth: 0, flex: 1 }}
                      placeholder="Quick-add note or task and press Enter…"
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                          e.preventDefault();
                          submitInline();
                        }
                      }}
                    />
                    <select className="select-pill" aria-label="Quick-add type" value={newType} onChange={(e) => setNewType(e.target.value as CardType)}>
                      <option value="note">Note</option><option value="checklist">Checklist</option>
                      <option value="quote">Quote</option><option value="code">Code</option><option value="sketch">Sketch</option>
                    </select>
                  </div>
                </td>
                <td>
                  <select aria-label="Quick-add priority" className="select-pill" value={newPriority} onChange={(e) => setNewPriority(e.target.value as TaskPriority)}>
                    {PRIORITY_FOLDERS.map((p) => (
                      <option key={p.key} value={p.key}>{p.code} {p.shortLabel}</option>
                    ))}
                  </select>
                </td>
                <td>
                  <select aria-label="Quick-add status" className="status-select" data-s={newStatus} value={newStatus} onChange={(e) => setNewStatus(e.target.value as TaskStatus)}>
                    {statusOptions.map((opt) => (
                      <option key={opt.key} value={opt.key}>{opt.label}</option>
                    ))}
                  </select>
                </td>
                <td style={{ color: "var(--text-muted)", fontSize: "var(--text-meta)" }}>—</td>
                <td style={{ color: "var(--text-muted)", fontSize: "var(--text-meta)" }}>Auto</td>
                <td>
                  <input
                    type="number"
                    inputMode="numeric"
                    aria-label="Quick-add estimated minutes"
                    min={1}
                    max={480}
                    className="inline-field"
                    style={{ width: 64 }}
                    value={newEstMin || ""}
                    onChange={(e) => {
                      const v = e.target.value;
                      setNewEstMin(v === "" ? 0 : Math.min(480, Math.max(0, parseInt(v, 10) || 0)));
                    }}
                    onBlur={() => setNewEstMin(Math.min(480, Math.max(1, newEstMin || 25)))}
                  />
                </td>
                <td>
                  <input
                    type="text"
                    className="inline-field"
                    style={{ minWidth: 72, maxWidth: 110 }}
                    placeholder="#tags"
                    value={newTags}
                    onChange={(e) => setNewTags(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        submitInline();
                      }
                    }}
                  />
                </td>
                <td>
                  <div className="desktop-quick-add-actions">
                    <input
                      type="date"
                      min={todayIso}
                      aria-label="Quick-add due date"
                      className="inline-field"
                      style={{ width: 118 }}
                      value={dueDraft}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDueDraft(val);
                        if (val >= todayIso) setNewDueDate(val);
                      }}
                      onBlur={() => {
                        if (!dueDraft || dueDraft < todayIso) {
                          setDueDraft(safeDue);
                          setNewDueDate(safeDue);
                        }
                      }}
                    />
                    <AutoStartTogglePill
                      checked={autoStart}
                      hasActiveFocus={hasActiveFocus}
                      onToggle={onToggleAutoStart}
                      compact
                    />
                    <button type="button" className="primary-btn" onClick={submitInline}>+ Add</button>
                  </div>
                </td>
              </tr>  );
}
