import { useEffect, useMemo, useRef, useState } from "react";
import { Check, CloudOff, Copy, RefreshCw, Settings2, Terminal, Trash2, X } from "lucide-react";
import type { SyncLogEntry, SyncSourceProgress } from "@atlas/shared";

interface SyncCliModalProps {
  open: boolean;
  isSyncing: boolean;
  isConnected: boolean;
  isOffline: boolean;
  hasError: boolean;
  autoSyncEnabled: boolean;
  logs: SyncLogEntry[];
  progress: SyncSourceProgress[];
  actionItemCount: number;
  knowledgeNoteCount: number;
  knowledgePendingDeltas: number;
  conflictCount?: number;
  lastSyncedAt: number | null;
  onRunSync: () => void;
  onResolveConflicts?: () => void;
  onClearLogs: () => void;
  onOpenSyncOptions: () => void;
  onClose: () => void;
}

function formatCliTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

function formatSourceTag(source: SyncLogEntry["source"]): string {
  if (source === "action") return "ACTION";
  if (source === "knowledge") return "KNOWLEDGE";
  return "ATLAS";
}

function formatLastSyncLabel(ts: number | null): string {
  if (!ts) return "Never";
  return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function SyncCliModal({
  open,
  isSyncing,
  isConnected,
  isOffline,
  hasError,
  autoSyncEnabled,
  logs,
  progress,
  actionItemCount,
  knowledgeNoteCount,
  knowledgePendingDeltas,
  conflictCount = 0,
  lastSyncedAt,
  onRunSync,
  onResolveConflicts,
  onClearLogs,
  onOpenSyncOptions,
  onClose,
}: SyncCliModalProps) {
  const [filter, setFilterState] = useState<"all" | "errors">(() => {
    try {
      const saved = localStorage.getItem("atlas_sync_cli_filter_v1");
      if (saved === "all" || saved === "errors") return saved;
    } catch { /* ignore */ }
    return "all";
  });
  const setFilter = (next: "all" | "errors") => {
    setFilterState(next);
    try {
      localStorage.setItem("atlas_sync_cli_filter_v1", next);
    } catch { /* ignore */ }
  };
  const [copied, setCopied] = useState(false);
  const logViewportRef = useRef<HTMLDivElement | null>(null);

  const errorCount = useMemo(
    () => logs.filter((entry) => entry.level === "error" || entry.level === "warn").length,
    [logs]
  );

  const visibleLogs = useMemo(() => {
    if (filter === "errors") {
      return logs.filter((entry) => entry.level === "error" || entry.level === "warn");
    }
    return logs;
  }, [logs, filter]);

  useEffect(() => {
    if (!open) return;
    const el = logViewportRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [open, visibleLogs.length, progress.length]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const statusBadge = isSyncing
    ? { label: "SYNCING", tone: "is-running" }
    : isOffline
    ? { label: "OFFLINE", tone: "is-warn" }
    : !isConnected
    ? { label: "NOT CONNECTED", tone: "is-muted" }
    : hasError || errorCount > 0
    ? { label: errorCount > 0 ? `${errorCount} ISSUE${errorCount === 1 ? "" : "S"}` : "ERROR", tone: "is-error" }
    : { label: "READY", tone: "is-ok" };

  const handleCopyLog = async () => {
    const text = logs
      .map((entry) => {
        const base = `[${formatCliTime(entry.timestamp)}] [${formatSourceTag(entry.source)}] [${entry.level.toUpperCase()}] ${entry.message}`;
        return entry.detail ? `${base}\n    ${entry.detail}` : base;
      })
      .join("\n");
    try {
      await navigator.clipboard.writeText(text || "(empty sync log)");
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="atlas-cli-backdrop" onClick={onClose}>
      <div
        className="atlas-cli-card"
        role="dialog"
        aria-modal="true"
        aria-label="Sync Console"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="atlas-cli-header">
          <div className="atlas-cli-title-group">
            <Terminal size={16} className="atlas-cli-title-icon" />
            <span className="atlas-cli-title">Sync Console</span>
            <span className={`atlas-cli-status ${statusBadge.tone}`}>{statusBadge.label}</span>
          </div>
          <button
            type="button"
            className="atlas-cli-icon-btn"
            onClick={onClose}
            aria-label="Close Sync Console"
          >
            <X size={18} />
          </button>
        </header>

        <div className="atlas-cli-summary">
          <span>
            Action: <strong>{actionItemCount}</strong> items · Knowledge: <strong>{knowledgeNoteCount}</strong> notes
            {knowledgePendingDeltas > 0 ? ` (${knowledgePendingDeltas} pending)` : ""}
          </span>
          <span>
            Mode: <strong>{autoSyncEnabled ? "Auto" : "Manual"}</strong> · Last sync: <strong>{formatLastSyncLabel(lastSyncedAt)}</strong>
          </span>
        </div>

        {(isSyncing || progress.length > 0) && (
          <div className="atlas-cli-active-panel" aria-live="polite">
            {progress.length > 0 ? (
              progress.map((item) => (
                <div key={item.source} className="atlas-cli-active-row">
                  <RefreshCw size={13} className="atlas-spin" />
                  <span className="atlas-cli-active-source">{formatSourceTag(item.source)}</span>
                  <span className="atlas-cli-active-phase">{item.phase}</span>
                  {item.currentItem && (
                    <span className="atlas-cli-active-item" title={item.currentItem}>
                      — {item.currentItem}
                    </span>
                  )}
                  {typeof item.processed === "number" && typeof item.total === "number" && item.total > 0 && (
                    <span className="atlas-cli-active-count">
                      [{item.processed}/{item.total}]
                    </span>
                  )}
                </div>
              ))
            ) : (
              <div className="atlas-cli-active-row">
                <RefreshCw size={13} className="atlas-spin" />
                <span className="atlas-cli-active-phase">Syncing with Google Drive…</span>
              </div>
            )}
          </div>
        )}

        <div className="atlas-cli-toolbar">
          <div className="atlas-cli-filters">
            <button
              type="button"
              className={`atlas-cli-filter-btn ${filter === "all" ? "is-active" : ""}`}
              onClick={() => setFilter("all")}
            >
              All ({logs.length})
            </button>
            <button
              type="button"
              className={`atlas-cli-filter-btn ${filter === "errors" ? "is-active" : ""} ${errorCount > 0 ? "has-errors" : ""}`}
              onClick={() => setFilter("errors")}
            >
              Errors / Warnings ({errorCount})
            </button>
          </div>

          <div className="atlas-cli-tools">
            <button
              type="button"
              className="atlas-cli-tool-btn"
              onClick={() => void handleCopyLog()}
              disabled={logs.length === 0}
              title="Copy sync log"
            >
              {copied ? <Check size={13} /> : <Copy size={13} />}
              <span>{copied ? "Copied" : "Copy"}</span>
            </button>
            <button
              type="button"
              className="atlas-cli-tool-btn"
              onClick={onClearLogs}
              disabled={logs.length === 0}
              title="Clear sync log"
            >
              <Trash2 size={13} />
              <span>Clear</span>
            </button>
          </div>
        </div>

        <div ref={logViewportRef} className="atlas-cli-viewport" role="log" aria-live="polite">
          {visibleLogs.length === 0 ? (
            <div className="atlas-cli-empty">
              {filter === "errors" ? (
                <span>No sync errors or warnings logged.</span>
              ) : (
                <>
                  <div>$ atlas sync --status</div>
                  <div className="atlas-cli-empty-hint">
                    Click &quot;Sync Now&quot; below to run Action &amp; Knowledge sync and stream live items and errors here.
                  </div>
                </>
              )}
            </div>
          ) : (
            visibleLogs.map((entry) => (
              <div key={entry.id} className={`atlas-cli-line is-${entry.level}`}>
                <span className="atlas-cli-ts">{formatCliTime(entry.timestamp)}</span>
                <span className={`atlas-cli-src is-${entry.source}`}>[{formatSourceTag(entry.source)}]</span>
                <span className="atlas-cli-msg">
                  {entry.message}
                  {entry.detail && <div className="atlas-cli-detail">↳ {entry.detail}</div>}
                </span>
              </div>
            ))
          )}
        </div>

        <footer className="atlas-cli-footer">
          <button
            type="button"
            className="atlas-cli-secondary-btn"
            onClick={onOpenSyncOptions}
          >
            <Settings2 size={14} />
            <span>Sync Options</span>
          </button>

          {conflictCount > 0 && onResolveConflicts && (
            <button
              type="button"
              className="atlas-cli-primary-btn is-warn"
              onClick={onResolveConflicts}
            >
              <span>Resolve Conflicts ({conflictCount})</span>
            </button>
          )}

          {isOffline ? (
            <button
              type="button"
              className="atlas-cli-primary-btn is-warn"
              onClick={onRunSync}
              disabled={isSyncing}
            >
              <CloudOff size={14} />
              <span>No Internet — Retry</span>
            </button>
          ) : !isConnected ? (
            <button
              type="button"
              className="atlas-cli-primary-btn"
              onClick={onOpenSyncOptions}
            >
              <span>Sign in with Google</span>
            </button>
          ) : (
            <button
              type="button"
              className="atlas-cli-primary-btn"
              onClick={onRunSync}
              disabled={isSyncing}
            >
              <RefreshCw size={14} className={isSyncing ? "atlas-spin" : ""} />
              <span>{isSyncing ? "Syncing…" : "Sync Now"}</span>
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}
