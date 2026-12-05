import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Cloud,
  CloudOff,
  FolderOpen,
  LogIn,
  Palette,
  RefreshCw,
  Settings,
  Trash2,
  X,
} from "lucide-react";
import { isAndroidTauriRuntime, isDesktopRuntime } from "../lib/nativeVault";
import { selectLiveNotes, THEME_OPTIONS, useVaultStore } from "../store/useVaultStore";

interface GlobalSettingsModalProps {
  open: boolean;
  onClose: () => void;
  onOpenSync: () => void;
}

export function GlobalSettingsModal({
  open,
  onClose,
  onOpenSync,
}: GlobalSettingsModalProps) {
  const {
    workspaces,
    activeWorkspaceId,
    notes,
    attachments,
    theme,
    diskVaultPath,
    sync,
    gdriveAccessToken,
    setTheme,
    setOffline,
    revealActiveWorkspaceInOs,
    factoryResetAllWorkspaces,
    syncWithGoogleDrive,
  } = useVaultStore();

  const [confirmReset, setConfirmReset] = useState(false);
  const [busy, setBusy] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [tesseraSyncStatus, setTesseraSyncStatus] = useState<{
    connected: boolean;
    syncing: boolean;
    itemCount: number;
    lastSyncedAt: number | null;
  } | null>(() => {
    const w = window as unknown as {
      __atlasTesseraSyncStatus?: { connected: boolean; syncing: boolean; itemCount: number; lastSyncedAt: number | null };
    };
    return w.__atlasTesseraSyncStatus ?? null;
  });

  useEffect(() => {
    const onSyncChange = () => {
      const w = window as unknown as {
        __atlasTesseraSyncStatus?: { connected: boolean; syncing: boolean; itemCount: number; lastSyncedAt: number | null };
      };
      setTesseraSyncStatus(w.__atlasTesseraSyncStatus ?? null);
    };
    window.addEventListener("atlas:sync-status-changed", onSyncChange);
    return () => window.removeEventListener("atlas:sync-status-changed", onSyncChange);
  }, []);

  useEffect(() => {
    if (!open) {
      setConfirmReset(false);
      setFeedback(null);
    }
  }, [open]);

  const activeWs = workspaces.find((w) => w.id === activeWorkspaceId) ?? workspaces[0];
  const liveNotes = useMemo(() => selectLiveNotes(notes), [notes]);
  const isConnected = Boolean(
    sync.googleConnected || gdriveAccessToken.trim().length > 10 || tesseraSyncStatus?.connected
  );

  if (!open) return null;

  const runtimeLabel = isAndroidTauriRuntime()
    ? "Android Native (Tauri v2)"
    : isDesktopRuntime()
    ? "Desktop Native (Tauri v2)"
    : "Web / Browser (IndexedDB)";

  const handleSyncNow = async () => {
    setSyncBusy(true);
    setFeedback(null);
    try {
      const w = window as unknown as {
        __atlasSyncTessera?: () => Promise<{ ok: boolean; message: string }>;
      };
      const [lRes, tRes] = await Promise.all([
        syncWithGoogleDrive("manual"),
        w.__atlasSyncTessera ? w.__atlasSyncTessera() : Promise.resolve({ ok: true, message: "Synced" }),
      ]);
      if (lRes.ok && tRes.ok) {
        setFeedback("Synced with Google Drive.");
      } else {
        setFeedback(`Knowledge: ${lRes.message} · Action: ${tRes.message}`);
      }
    } finally {
      setSyncBusy(false);
    }
  };

  const handleFactoryReset = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await factoryResetAllWorkspaces();
      setConfirmReset(false);
      setFeedback("Factory data reset complete. Action and Knowledge are now blank.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="lw-modal-backdrop" onClick={onClose}>
      <div
        className="lw-modal-card"
        role="dialog"
        aria-modal="true"
        aria-label="Global Settings"
        style={{ maxWidth: 500 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="lw-sheet-handle" aria-hidden="true" />
        {/* Header */}
        <div className="lw-modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 650, fontSize: "var(--text-body)" }}>
            <Settings size={18} style={{ color: "var(--accent)" }} />
            <span>Global Settings</span>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close Global Settings">
            <X size={20} />
          </button>
        </div>

        {/* 1. Global Theme */}
        <section className="lw-sync-card">
          <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600, fontSize: "var(--text-secondary)" }}>
            <Palette size={14} style={{ color: "var(--accent)" }} />
            Theme
          </div>

          <div className="lw-btn-grid-2">
            {THEME_OPTIONS.map((opt) => {
              const active = theme === opt.id;
              return (
                <button
                  key={opt.id}
                  onClick={() => setTheme(opt.id)}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    padding: "8px 10px",
                    borderRadius: 9,
                    border: `1px solid ${active ? "var(--accent)" : "var(--border-subtle)"}`,
                    background: active ? "var(--accent-soft)" : "var(--bg-app)",
                    cursor: "pointer",
                    textAlign: "left",
                    minWidth: 0,
                  }}
                >
                  <span style={{ fontSize: "var(--text-meta)", fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {opt.label}
                  </span>
                  <span
                    style={{
                      width: 14,
                      height: 14,
                      borderRadius: 4,
                      background: opt.swatchBg,
                      border: "1px solid var(--border-strong)",
                      flexShrink: 0,
                    }}
                  />
                </button>
              );
            })}
          </div>
        </section>

        {/* 2. Global Google Drive Sync */}
        <section className="lw-sync-card">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <span style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600, fontSize: "var(--text-secondary)" }}>
              {sync.offline ? <CloudOff size={14} style={{ color: "var(--status-warn)" }} /> : <Cloud size={14} style={{ color: "var(--accent)" }} />}
              Google Drive Sync
            </span>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: "var(--text-micro)", color: "var(--text-secondary)", cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={sync.offline}
                onChange={(e) => setOffline(e.target.checked)}
                style={{ accentColor: "var(--status-warn)" }}
              />
              Offline mode
            </label>
          </div>

          <div style={{ fontSize: "var(--text-meta)", color: "var(--text-secondary)", lineHeight: 1.5 }}>
            Status:{" "}
            <strong style={{ color: "var(--text-primary)" }}>
              {sync.offline ? "Offline (Queued Locally)" : isConnected ? "Connected to Google Drive" : "Not signed in"}
            </strong>
            <br />
            Data: {tesseraSyncStatus?.itemCount ?? 0} tasks/items · {liveNotes.length} notes · {attachments.length} files
            <br />
            Runtime: <span style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-micro)" }}>{runtimeLabel}</span>
            {diskVaultPath && (
              <>
                <br />
                Vault Folder:{" "}
                <span style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-micro)", wordBreak: "break-all" }}>
                  {diskVaultPath}
                </span>
              </>
            )}
          </div>

          {isConnected ? (
            <button
              type="button"
              className="lw-primary-btn"
              disabled={syncBusy || sync.offline}
              onClick={() => void handleSyncNow()}
              style={{ width: "100%", height: 38 }}
            >
              <RefreshCw size={15} className={syncBusy ? "spin" : ""} /> {syncBusy ? "Syncing…" : "Sync Now"}
            </button>
          ) : (
            <button
              type="button"
              className="lw-primary-btn"
              disabled={sync.offline}
              onClick={() => {
                onClose();
                onOpenSync();
              }}
              style={{ width: "100%", height: 38 }}
            >
              <LogIn size={15} /> Sign in with Google
            </button>
          )}

          <div className="lw-btn-grid-2">
            <button
              className="icon-btn bordered"
              style={{ height: 34, width: "100%", fontSize: "var(--text-meta)" }}
              onClick={() => {
                onClose();
                onOpenSync();
              }}
            >
              <Cloud size={14} /> Sync &amp; Encryption Options
            </button>
            {isDesktopRuntime() && !isAndroidTauriRuntime() && diskVaultPath ? (
              <button
                className="icon-btn bordered"
                style={{ height: 34, width: "100%", fontSize: "var(--text-meta)" }}
                onClick={() => void revealActiveWorkspaceInOs()}
              >
                <FolderOpen size={14} /> Reveal Folder
              </button>
            ) : (
              <div
                style={{
                  height: 34,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: "var(--text-meta)",
                  color: "var(--text-muted)",
                  borderRadius: 7,
                  border: "1px solid var(--border-subtle)",
                }}
              >
                {activeWs?.name ?? "Personal Lore"}
              </div>
            )}
          </div>
        </section>

        {/* 3. Global Factory Data Reset */}
        <section className="lw-sync-card">
          <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600, fontSize: "var(--text-secondary)", color: "var(--carry-t3-fg)" }}>
            <Trash2 size={14} />
            Factory Data Reset
          </div>

          <div style={{ fontSize: "var(--text-meta)", color: "var(--text-secondary)", lineHeight: 1.5 }}>
            Permanently erase all tasks, boards, focus sessions, notes, canvases, and attachments
            across both Action and Knowledge, leaving a clean blank workspace.
          </div>

          {confirmReset ? (
            <div
              style={{
                padding: 10,
                borderRadius: 9,
                background: "var(--bg-app)",
                border: "1px solid var(--carry-t3-border)",
                display: "grid",
                gap: 8,
              }}
            >
              <div style={{ fontSize: "var(--text-meta)", fontWeight: 600, color: "var(--carry-t3-fg)", display: "flex", alignItems: "center", gap: 6 }}>
                <AlertTriangle size={14} />
                Erase all data in both Action and Knowledge?
              </div>
              <div className="lw-btn-grid-2">
                <button
                  disabled={busy}
                  onClick={() => setConfirmReset(false)}
                  className="icon-btn bordered"
                  style={{ height: 34, width: "100%" }}
                >
                  Cancel
                </button>
                <button
                  disabled={busy}
                  onClick={() => void handleFactoryReset()}
                  style={{
                    height: 34,
                    borderRadius: 8,
                    border: "none",
                    background: "#c83254",
                    color: "#fff",
                    fontWeight: 600,
                    fontSize: "var(--text-secondary)",
                    cursor: "pointer",
                  }}
                >
                  {busy ? "Resetting..." : "Confirm Factory Reset"}
                </button>
              </div>
            </div>
          ) : (
            <button
              disabled={busy}
              onClick={() => setConfirmReset(true)}
              className="icon-btn bordered"
              style={{
                height: 36,
                width: "100%",
                fontSize: "var(--text-meta)",
                color: "var(--carry-t3-fg)",
                borderColor: "var(--carry-t3-border)",
              }}
            >
              <Trash2 size={14} /> Factory Data Reset
            </button>
          )}
        </section>

        {feedback && (
          <div
            style={{
              padding: "9px 12px",
              borderRadius: 9,
              fontSize: "var(--text-meta)",
              lineHeight: 1.45,
              background: "var(--bg-surface)",
              border: "1px solid var(--status-ok)",
              color: "var(--status-ok)",
            }}
          >
            {feedback}
          </div>
        )}
      </div>
    </div>
  );
}
