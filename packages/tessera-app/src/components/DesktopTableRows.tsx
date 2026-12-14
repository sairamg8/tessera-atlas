import { Fragment } from "react";
import type { ActiveFocusState, ClusterZone, TaskPriority, TaskStatus, TesseraItem, VitalityState, Workspace } from "@tessera/core";
import { PRIORITY_FOLDERS, formatDueDateLabel, formatFocusDisplay, formatTimeAgo, getTimeBucketLabel } from "@tessera/core";
import { useLocalDayKey } from "../hooks/useLocalDayKey";

export interface TableGroup {
  label: string | null;
  rows: TesseraItem[];
}

interface TaskRowsProps {
  grouped: TableGroup[];
  empty: boolean;
  isAllWs: boolean;
  wsMap: Map<string, Workspace>;
  statusOptions: Array<{ key: string; label: string }>;
  activeFocus: ActiveFocusState | null;
  onSelectItem: (id: string) => void;
  onUpdateItem: (id: string, patch: Partial<TesseraItem>) => void;
  onStartFocus: (id: string) => void;
  onClearFilters?: () => void;
}

interface DesktopTableRowsProps extends TaskRowsProps {
  colSpan: number;
  clMap: Map<string, ClusterZone>;
}

const PRIO_COLORS = new Map(PRIORITY_FOLDERS.map((p) => [p.key, p.color]));

export function DesktopTableRows({ grouped, empty, colSpan, isAllWs, wsMap, clMap, statusOptions, activeFocus, onSelectItem, onUpdateItem, onStartFocus, onClearFilters }: DesktopTableRowsProps) {
  useLocalDayKey();
  return <>
              {grouped.map((g, gIdx) => (
                <Fragment key={g.label ?? `grp_${gIdx}`}>
                  {g.label && (
                    <tr className="jira-group-row">
                      <td colSpan={colSpan}>{g.label} ({g.rows.length})</td>
                    </tr>
                  )}
                  {g.rows.map((item) => {
                    const ws = wsMap.get(item.workspaceId);
                    const cl = item.clusterId ? clMap.get(item.clusterId) : null;
                    const isFocusing = activeFocus?.itemId === item.id;
                    const focusLabel = isFocusing && activeFocus
                      ? `${activeFocus.running ? "⏱" : "⏸"} ${formatFocusDisplay(activeFocus)}`
                      : `▶ ${item.estimatedMin || 25}m`;
                    const excerpt = item.type === "checklist"
                      ? `${(item.items ?? []).filter((i) => i.done).length}/${(item.items ?? []).length} tasks done`
                      : item.body.replace(/\s+/g, " ").slice(0, 74);
                    const prioColor = PRIO_COLORS.get(item.priority || "medium") ?? "var(--active)";

                    return (
                      <tr key={item.id} onClick={() => onSelectItem(item.id)}>
                        <td><span className="key-badge">{item.key}</span></td>
                        {isAllWs && (
                          <td>
                            <span className="key-badge">{ws ? `${ws.icon} ${ws.name}` : "Workspace"}</span>
                          </td>
                        )}
                        <td style={{ maxWidth: 320 }}>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectItem(item.id);
                            }}
                            style={{ border: "none", background: "transparent", padding: 0, textAlign: "left", font: "inherit", color: "inherit", fontWeight: 600, marginBottom: 2, overflowWrap: "anywhere", cursor: "pointer" }}
                          >
                            {item.title || "Untitled"}
                          </button>
                          <div style={{ fontSize: "var(--text-meta)", color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {excerpt || `${item.type} · click to open`}
                          </div>
                        </td>
                        <td onClick={(e) => e.stopPropagation()}>
                          <select
                            aria-label={`Priority for ${item.key}`}
                            className="select-pill"
                            style={{ color: prioColor, fontWeight: 700 }}
                            value={item.priority || "medium"}
                            onChange={(e) => onUpdateItem(item.id, { priority: e.target.value as TaskPriority })}
                          >
                            {PRIORITY_FOLDERS.map((p) => (
                              <option key={p.key} value={p.key}>{p.code}</option>
                            ))}
                          </select>
                        </td>
                        <td onClick={(e) => e.stopPropagation()}>
                          <select
                            aria-label={`Status for ${item.key}`}
                            className="status-select"
                            data-s={item.status}
                            value={item.status}
                            onChange={(e) => onUpdateItem(item.id, { status: e.target.value as TaskStatus })}
                          >
                            {statusOptions.map((opt) => (
                              <option key={opt.key} value={opt.key}>{opt.label}</option>
                            ))}
                          </select>
                        </td>
                        <td onClick={(e) => e.stopPropagation()}>
                          <select
                            aria-label={`Vitality for ${item.key}`}
                            className="select-pill"
                            value={item.vitality}
                            onChange={(e) => onUpdateItem(item.id, { vitality: e.target.value as VitalityState })}
                          >
                            <option value="spark">✦ Spark</option>
                            <option value="active">● Active</option>
                            <option value="crystallized">◆ Crystal</option>
                            <option value="patina">◌ Patina</option>
                          </select>
                        </td>
                        <td style={{ fontSize: "var(--text-meta)", color: "var(--text-secondary)", whiteSpace: "nowrap" }}>
                          {cl ? cl.name : "—"}
                        </td>
                        <td onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            className={`focus-btn ${isFocusing && activeFocus ? (activeFocus.isOvertime ? "overtime" : activeFocus.running ? "running" : "paused") : ""}`}
                            onClick={() => onStartFocus(item.id)}
                          >
                            {focusLabel}
                          </button>
                        </td>
                        <td>
                          <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                            {item.tags.slice(0, 2).map((t) => (
                              <span key={t} className="key-badge">#{t}</span>
                            ))}
                          </div>
                        </td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          {(() => {
                            const dueMeta = formatDueDateLabel(item.dueDate, { completed: item.status === "done" });
                            const isOverdue = dueMeta.tone === "overdue" && item.status !== "done";
                            return (
                              <>
                                <span className={`vitality-pill ${isOverdue ? "overdue-pill" : "active"}`}>
                                  {dueMeta.tone !== "none" ? dueMeta.label : getTimeBucketLabel(item.updatedAt || item.createdAt)}
                                </span>
                                {item.carriedFromDate && item.status !== "done" && (
                                  <span className="todo-carried-pill" style={{ marginLeft: 4 }} title={`Carried forward from ${item.carriedFromDate}`}>
                                    ↻
                                  </span>
                                )}{" "}
                                <span style={{ fontSize: "var(--text-micro)", color: "var(--text-muted)" }}>{formatTimeAgo(item.updatedAt)}</span>
                              </>
                            );
                          })()}
                        </td>
                      </tr>
                    );
                  })}
                </Fragment>
              ))}

              {empty && (
                <tr>
                  <td colSpan={colSpan} style={{ textAlign: "center", padding: 28, color: "var(--text-muted)" }}>
                    <div>No notes match the current workspace or filter.</div>
                    {onClearFilters && (
                      <button type="button" className="pill-btn" style={{ marginTop: 10 }} onClick={onClearFilters}>
                        Clear filters
                      </button>
                    )}
                  </td>
                </tr>
              )}
  </>;
}
