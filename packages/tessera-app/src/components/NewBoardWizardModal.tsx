import { useEffect, useState } from "react";
import type {
  Attachment,
  ConflictPolicy,
  DriveSyncMeta,
  SyncConflict,
  TaskPriority,
  TesseraItem,
  TonePreset,
  ToneSettings,
  ViewLens,
  Workspace
} from "@tessera/core";
import { formatTimeAgo } from "@tessera/core";
import { Bell, Cloud, Pin, Search } from "lucide-react";
import {
  checkAndroidNotificationPermission,
  checkAndroidOverlayPermission,
  copyTextToClipboard,
  isAndroidNative,
  isDesktopNative,
  openExternalUrl,
  requestAndroidNotificationPermission,
  requestAndroidOverlayPermission
} from "../services/storage";
export function NewBoardWizardModal({
  open,
  workspaces,
  items,
  preset,
  onClose,
  onCreate
}: {
  open: boolean;
  workspaces: Workspace[];
  items: TesseraItem[];
  preset: { wsId?: string; taskId?: string | null; taskKey?: string | null; defaultTitle?: string } | null;
  onClose: () => void;
  onCreate: (payload: {
    title: string;
    workspaceId: string;
    mode: "standalone" | "existing" | "new_task";
    taskId: string | null;
    taskKey: string | null;
    newTaskPriority: TaskPriority;
    newTaskMinutes: number;
    keepOpen: boolean;
  }) => void;
}) {
  const [title, setTitle] = useState("");
  const [wsId, setWsId] = useState(workspaces.find((w) => !w.deletedAt)?.id ?? "ws_personal");
  const [mode, setMode] = useState<"standalone" | "existing" | "new_task">("standalone");
  const [selectedTaskId, setSelectedTaskId] = useState(items[0]?.id ?? "");
  const [priority, setPriority] = useState<TaskPriority>("medium");
  const [minutes, setMinutes] = useState(25);
  const [pinned, setPinned] = useState(false);

  const wsTasks = items.filter((i) => !i.deletedAt && i.workspaceId === wsId);

  useEffect(() => {
    if (!open) return;
    const initWs = preset?.wsId ?? workspaces.find((w) => !w.deletedAt)?.id ?? "ws_personal";
    setTitle(preset?.defaultTitle ?? "");
    setWsId(initWs);
    setMode(preset?.taskId || preset?.taskKey ? "existing" : "standalone");
    const scoped = items.filter((i) => !i.deletedAt && i.workspaceId === initWs);
    const matched =
      (preset?.taskId ? items.find((i) => i.id === preset.taskId && !i.deletedAt) : null) ??
      (preset?.taskKey ? items.find((i) => i.key === preset.taskKey && !i.deletedAt) : null) ??
      scoped[0] ??
      items.find((i) => !i.deletedAt);
    setSelectedTaskId(matched?.id ?? "");
    setPriority("medium");
    setMinutes(25);
  // Do not reset user edits when background sync changes the backing arrays.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, preset]);

  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        onClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => {
          e.preventDefault();
          setPinned((p) => !p);
        }}
        title="Right-click to pin dialog open after creating"
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h3 style={{ margin: 0, fontFamily: "var(--font-display)" }}>New Excalidraw Whiteboard</h3>
          <button
            type="button"
            className={`icon-btn pin-btn ${pinned ? "pinned" : ""}`}
            onClick={() => setPinned((p) => !p)}
            title={pinned ? "Pinned open (click or right-click to unpin)" : "Pin open (or right-click)"}
          >
            <Pin size={13} />
          </button>
        </div>

        <input
          autoFocus
          type="text"
          className="inline-field"
          placeholder="Board title (e.g. Sync Architecture, Sprint Flow…)"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />

        <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "var(--text-meta)" }}>
          <span>Workspace Folder:</span>
          <select
            className="select-pill"
            value={wsId}
            onChange={(e) => {
              const nextWs = e.target.value;
              setWsId(nextWs);
              const firstInWs = items.find((i) => !i.deletedAt && i.workspaceId === nextWs);
              setSelectedTaskId(firstInWs?.id ?? "");
            }}
          >
            {workspaces.filter((w) => !w.deletedAt).map((w) => (
              <option key={w.id} value={w.id}>{w.icon} {w.name}</option>
            ))}
          </select>
        </label>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(96px, 1fr))", gap: 6 }}>
          {(
            [
              { id: "standalone", label: "Standalone" },
              { id: "existing", label: "Link Existing Task" },
              { id: "new_task", label: "New Task + Board" }
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`ws-tab ${mode === opt.id ? "active" : ""}`}
              style={{ justifyContent: "center" }}
              onClick={() => setMode(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {mode === "existing" && (
          <select className="select-pill" value={selectedTaskId} onChange={(e) => setSelectedTaskId(e.target.value)}>
            {wsTasks.length === 0 && <option value="">No tasks in this workspace</option>}
            {wsTasks.map((i) => (
              <option key={i.id} value={i.id}>{i.key} · {i.title}</option>
            ))}
          </select>
        )}

        {mode === "new_task" && (
          <div style={{ display: "flex", gap: 10, alignItems: "center", fontSize: "var(--text-meta)" }}>
            <label style={{ display: "flex", alignItems: "center", gap: 5 }}>
              Priority:
              <select className="select-pill" value={priority} onChange={(e) => setPriority(e.target.value as TaskPriority)}>
                <option value="critical">🔥 P0 Critical</option>
                <option value="high">🔴 P1 High</option>
                <option value="medium">🟡 P2 Normal</option>
                <option value="low">🟢 P3 Low</option>
              </select>
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 5 }}>
              Min:
              <input
                type="number"
                min={1}
                max={480}
                className="inline-field"
                style={{ width: 64 }}
                value={minutes || ""}
                onChange={(e) => {
                  const v = e.target.value;
                  setMinutes(v === "" ? 0 : Math.min(480, Math.max(0, parseInt(v, 10) || 0)));
                }}
                onBlur={() => setMinutes((m) => Math.min(480, Math.max(1, m || 25)))}
              />
            </label>
          </div>
        )}

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: "var(--text-micro)", color: "var(--text-muted)" }}>
            {pinned ? "📌 Pinned open" : "Auto-closes on create"}
          </span>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="pill-btn" onClick={onClose}>Cancel</button>
            <button
              type="button"
              className="primary-btn"
              disabled={!title.trim() || (mode === "existing" && wsTasks.length === 0)}
              onClick={() => {
                if (!title.trim()) return;
                const chosen = wsTasks.find((t) => t.id === selectedTaskId);
                onCreate({
                  title: title.trim(),
                  workspaceId: wsId,
                  mode,
                  taskId: mode === "existing" ? chosen?.id ?? null : null,
                  taskKey: mode === "existing" ? chosen?.key ?? null : null,
                  newTaskPriority: priority,
                  newTaskMinutes: Math.min(480, Math.max(1, minutes || 25)),
                  keepOpen: pinned
                });
                if (pinned) setTitle("");
              }}
            >
              Create Board
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
