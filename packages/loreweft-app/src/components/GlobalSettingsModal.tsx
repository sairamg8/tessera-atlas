import { useCallback, useEffect, useMemo, useState } from "react";
import { atlasBus, atlasSyncCoordinator, reportError, type TesseraSyncStatus } from "@atlas/shared";
import { Activity, Cloud, CloudOff, FolderOpen, LogIn, Palette, RefreshCw, Settings, Terminal, X } from "lucide-react";
import { isAndroidTauriRuntime, isDesktopRuntime } from "../lib/nativeVault";
import { selectLiveNotes, THEME_OPTIONS, useVaultStore } from "../store/useVaultStore";
import {
  AndroidBubblePermissionsSection,
  type AndroidPermissionSnapshot,
} from "./settings/AndroidBubblePermissionsSection";
import { FactoryResetSection } from "./settings/FactoryResetSection";
import { NewNoteModeSetting } from "./settings/NewNoteModeSetting";
import { CodeLineNumbersSetting } from "./settings/CodeLineNumbersSetting";

const BUBBLE_ENABLED_STORAGE_KEY = "tessera_floating_bubble_enabled_v1";
const TABLE_FOCUS_ACTIVITY_KEY = "tessera_show_table_focus_activity_v1";
const AUTO_CARRY_TODOS_KEY = "tessera_auto_carry_todos_v1";

function readBoolStorage(key: string, defaultValue: boolean): boolean {
  if (typeof window === "undefined") return defaultValue;
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return defaultValue;
    return raw !== "false";
  } catch {
    return defaultValue;
  }
}

function readBubbleEnabled(): boolean {
  if (typeof window === "undefined") return true;
  const bridge = (window as unknown as {
    TesseraAndroid?: { isFloatingBubbleEnabled?: () => boolean };
  }).TesseraAndroid;
  if (bridge?.isFloatingBubbleEnabled) {
    try {
      const nativeEnabled = Boolean(bridge.isFloatingBubbleEnabled());
      try {
        localStorage.setItem(BUBBLE_ENABLED_STORAGE_KEY, nativeEnabled ? "true" : "false");
      } catch {
        // Ignore storage sync errors
      }
      return nativeEnabled;
    } catch {
      // Fall through to localStorage
    }
  }
  try {
    return localStorage.getItem(BUBBLE_ENABLED_STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
}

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
    revealActiveWorkspaceInOs,
    factoryResetAllWorkspaces,
    syncWithGoogleDrive,
  } = useVaultStore();

  const [confirmReset, setConfirmReset] = useState(false);
  const [busy, setBusy] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const isAndroidRuntime = isAndroidTauriRuntime();
  const [bubbleEnabled, setBubbleEnabled] = useState<boolean>(() => readBubbleEnabled());
  const [showTableFocusActivity, setShowTableFocusActivity] = useState<boolean>(() =>
    readBoolStorage(TABLE_FOCUS_ACTIVITY_KEY, false)
  );
  const [autoCarryTodos, setAutoCarryTodos] = useState<boolean>(() =>
    readBoolStorage(AUTO_CARRY_TODOS_KEY, true)
  );
  const [androidPerms, setAndroidPerms] = useState<AndroidPermissionSnapshot>({
    overlay: null,
    notif: null,
    exactAlarm: null,
    batteryExempt: null,
  });

  const refreshAndroidPerms = useCallback(() => {
    if (!isAndroidRuntime || typeof window === "undefined") return;
    const bridge = (window as unknown as {
      TesseraAndroid?: {
        hasOverlayPermission?: () => boolean;
        hasNotificationPermission?: () => boolean;
        hasExactAlarmPermission?: () => boolean;
        isIgnoringBatteryOptimizations?: () => boolean;
        isFloatingBubbleEnabled?: () => boolean;
      };
    }).TesseraAndroid;
    if (!bridge) return;
    setAndroidPerms({
      overlay: bridge.hasOverlayPermission ? Boolean(bridge.hasOverlayPermission()) : false,
      notif: bridge.hasNotificationPermission ? Boolean(bridge.hasNotificationPermission()) : false,
      exactAlarm: bridge.hasExactAlarmPermission ? Boolean(bridge.hasExactAlarmPermission()) : true,
      batteryExempt: bridge.isIgnoringBatteryOptimizations
        ? Boolean(bridge.isIgnoringBatteryOptimizations())
        : true,
    });
    if (bridge.isFloatingBubbleEnabled) {
      const nextBubble = Boolean(bridge.isFloatingBubbleEnabled());
      setBubbleEnabled(nextBubble);
      try {
        localStorage.setItem(BUBBLE_ENABLED_STORAGE_KEY, nextBubble ? "true" : "false");
      } catch {
        // Ignore storage sync errors
      }
    }
  }, [isAndroidRuntime]);

  useEffect(() => {
    const offFocusAct = atlasBus.on("focus-activity-setting-changed", ({ showOnTable }) =>
      setShowTableFocusActivity(showOnTable)
    );
    const offCarry = atlasBus.on("todos-carryover-setting-changed", ({ enabled }) =>
      setAutoCarryTodos(enabled)
    );
    return () => {
      offFocusAct();
      offCarry();
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    setShowTableFocusActivity(readBoolStorage(TABLE_FOCUS_ACTIVITY_KEY, false));
    setAutoCarryTodos(readBoolStorage(AUTO_CARRY_TODOS_KEY, true));
    if (!isAndroidRuntime) return;
    refreshAndroidPerms();
    const onFocus = () => {
      if (document.visibilityState === "visible") {
        refreshAndroidPerms();
      }
    };
    const onBubbleSync = () => setBubbleEnabled(readBubbleEnabled());
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    const offBubble = atlasBus.on("bubble-setting-changed", onBubbleSync);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
      offBubble();
    };
  }, [open, isAndroidRuntime, refreshAndroidPerms]);

  const handleToggleBubbleEnabled = (enabled: boolean) => {
    setBubbleEnabled(enabled);
    try {
      localStorage.setItem(BUBBLE_ENABLED_STORAGE_KEY, enabled ? "true" : "false");
    } catch {
      // Ignore storage write errors
    }
    const bridge = (window as unknown as {
      TesseraAndroid?: { setFloatingBubbleEnabled?: (v: boolean) => void };
    }).TesseraAndroid;
    try {
      bridge?.setFloatingBubbleEnabled?.(enabled);
    } catch {
      // Ignore native bridge errors
    }
    atlasBus.emit("bubble-setting-changed", { enabled });
  };

  const [tesseraSyncStatus, setTesseraSyncStatus] = useState<TesseraSyncStatus | null>(() =>
    atlasBus.getTesseraSyncStatus()
  );
  const [networkOffline, setNetworkOffline] = useState<boolean>(
    () => !atlasSyncCoordinator.getTelemetry().reachability.online
  );

  useEffect(() => {
    const offSync = atlasBus.on("sync-status-changed", () => {
      setTesseraSyncStatus(atlasBus.getTesseraSyncStatus());
    });
    const offCoord = atlasSyncCoordinator.subscribe((snap) => {
      setNetworkOffline(!snap.reachability.online);
    });
    return () => {
      offSync();
      offCoord();
    };
  }, []);

  useEffect(() => {
    if (!open) {
      setConfirmReset(false);
      setFeedback(null);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const activeWs = workspaces.find((w) => w.id === activeWorkspaceId) ?? workspaces[0];
  const liveNotes = useMemo(() => selectLiveNotes(notes), [notes]);
  const isConnected = Boolean(
    sync.googleConnected || gdriveAccessToken.trim().length > 10 || tesseraSyncStatus?.connected
  );

  const [backupsReloadToken, setBackupsReloadToken] = useState(0);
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
      const [lRes, tRes] = await Promise.all([
        syncWithGoogleDrive("manual"),
        atlasBus.syncTessera().then((r) => r ?? { ok: true, message: "Synced" }),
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
      setFeedback(
        isDesktopRuntime()
          ? "Factory data reset complete. A dated backup was saved; restore it below if needed."
          : "Factory data reset complete. Action and Knowledge are now blank."
      );
    } catch (err) {
      setFeedback(reportError(err, "Factory reset stopped: nothing was erased"));
    } finally {
      setBusy(false);
      setBackupsReloadToken((n) => n + 1);
    }
  };

  return (
    <div className="lw-modal-backdrop" onClick={onClose}>
      <div
        className="lw-modal-card lw-settings-modal-card"
        role="dialog"
        aria-modal="true"
        aria-label="Global Settings"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="lw-sheet-handle" aria-hidden="true" />
        <div className="lw-modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 650, fontSize: "var(--text-body)" }}>
            <Settings size={18} style={{ color: "var(--accent)" }} />
            <span>Global Settings</span>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close Global Settings">
            <X size={20} />
          </button>
        </div>

        <section className="lw-sync-card">
          <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600, fontSize: "var(--fs-secondary)" }}>
            <Palette size={14} style={{ color: "var(--accent)" }} />
            Theme
          </div>

          <div className="lw-btn-grid-2">
            {THEME_OPTIONS.map((opt) => {
              const active = theme === opt.id;
              return (
                <button
                  type="button"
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

        <NewNoteModeSetting />
        <CodeLineNumbersSetting />

        <section className="lw-sync-card">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <span style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600, fontSize: "var(--fs-secondary)" }}>
              {networkOffline ? <CloudOff size={14} style={{ color: "var(--status-warn)" }} /> : <Cloud size={14} style={{ color: "var(--accent)" }} />}
              Google Drive Sync
            </span>
            <span
              style={{
                fontSize: "var(--text-micro)",
                fontWeight: 600,
                color: networkOffline ? "var(--status-warn)" : "var(--text-muted)",
              }}
            >
              {networkOffline ? "No Internet" : "Auto"}
            </span>
          </div>

          <div style={{ fontSize: "var(--text-meta)", color: "var(--text-secondary)", lineHeight: 1.5 }}>
            Status:{" "}
            <strong style={{ color: "var(--text-primary)" }}>
              {networkOffline ? "Offline (No Internet — Queued Locally)" : isConnected ? "Connected to Google Drive" : "Not signed in"}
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
              disabled={syncBusy || networkOffline}
              onClick={() => void handleSyncNow()}
              style={{ width: "100%", minHeight: 42 }}
            >
              <RefreshCw size={15} className={syncBusy ? "atlas-spin" : ""} /> {syncBusy ? "Syncing…" : "Sync Now"}
            </button>
          ) : (
            <button
              type="button"
              className="lw-primary-btn"
              disabled={networkOffline}
              onClick={() => {
                onClose();
                onOpenSync();
              }}
              style={{ width: "100%", minHeight: 42 }}
            >
              <LogIn size={15} /> Sign in with Google
            </button>
          )}

          <div className="lw-btn-grid-2">
            <button
              type="button"
              className="icon-btn bordered"
              style={{ minHeight: 40, width: "100%", fontSize: "var(--text-meta)" }}
              onClick={() => {
                onClose();
                atlasBus.emit("open-sync-cli");
              }}
            >
              <Terminal size={14} /> View Sync Console
            </button>
            <button
              type="button"
              className="icon-btn bordered"
              style={{ minHeight: 40, width: "100%", fontSize: "var(--text-meta)" }}
              onClick={() => {
                onClose();
                onOpenSync();
              }}
            >
              <Cloud size={14} /> Sync &amp; Encryption Options
            </button>
            {isDesktopRuntime() && !isAndroidTauriRuntime() && diskVaultPath ? (
              <button
                type="button"
                className="icon-btn bordered"
                style={{ minHeight: 40, width: "100%", fontSize: "var(--text-meta)", gridColumn: "1 / -1" }}
                onClick={() => void revealActiveWorkspaceInOs()}
              >
                <FolderOpen size={14} /> Reveal Folder ({activeWs?.name ?? "Personal Lore"})
              </button>
            ) : null}
          </div>
        </section>

        <section className="lw-sync-card">
          <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600, fontSize: "var(--fs-secondary)" }}>
            <Activity size={14} style={{ color: "var(--accent)" }} />
            Focus Activity &amp; Daily Todos
          </div>

          <label
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              padding: "8px 10px",
              borderRadius: 9,
              background: "var(--bg-app)",
              border: "1px solid var(--border-subtle)",
              cursor: "pointer",
            }}
          >
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: "var(--text-meta)", fontWeight: 600, color: "var(--text-primary)" }}>
                Show Focus Activity on Table
              </div>
              <div style={{ fontSize: "var(--text-micro)", color: "var(--text-secondary)", lineHeight: 1.4 }}>
                Displayed by default in Todos Table; always accessible globally from the top bar.
              </div>
            </div>
            <input
              type="checkbox"
              checked={showTableFocusActivity}
              onChange={(e) => {
                const next = e.target.checked;
                setShowTableFocusActivity(next);
                try {
                  localStorage.setItem(TABLE_FOCUS_ACTIVITY_KEY, next ? "true" : "false");
                } catch {
                  // Ignore storage write errors
                }
                atlasBus.emit("focus-activity-setting-changed", { showOnTable: next });
              }}
              style={{ width: 18, height: 18, accentColor: "var(--accent)", flexShrink: 0 }}
            />
          </label>

          <label
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              padding: "8px 10px",
              borderRadius: 9,
              background: "var(--bg-app)",
              border: "1px solid var(--border-subtle)",
              cursor: "pointer",
            }}
          >
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: "var(--text-meta)", fontWeight: 600, color: "var(--text-primary)" }}>
                Auto-carry forward unfinished daily todos
              </div>
              <div style={{ fontSize: "var(--text-micro)", color: "var(--text-secondary)", lineHeight: 1.4 }}>
                Automatically rolls over unfinished tasks from prior days into Today.
              </div>
            </div>
            <input
              type="checkbox"
              checked={autoCarryTodos}
              onChange={(e) => {
                const next = e.target.checked;
                setAutoCarryTodos(next);
                try {
                  localStorage.setItem(AUTO_CARRY_TODOS_KEY, next ? "true" : "false");
                } catch {
                  // Ignore storage write errors
                }
                atlasBus.emit("todos-carryover-setting-changed", { enabled: next });
              }}
              style={{ width: 18, height: 18, accentColor: "var(--accent)", flexShrink: 0 }}
            />
          </label>
        </section>

        {isAndroidRuntime && (
          <AndroidBubblePermissionsSection
            bubbleEnabled={bubbleEnabled}
            onToggleBubbleEnabled={handleToggleBubbleEnabled}
            androidPerms={androidPerms}
            onRefreshPerms={refreshAndroidPerms}
          />
        )}

        <FactoryResetSection
          confirmReset={confirmReset}
          busy={busy}
          onStartConfirm={() => setConfirmReset(true)}
          onCancelConfirm={() => setConfirmReset(false)}
          onConfirmReset={handleFactoryReset}
          backupsReloadToken={backupsReloadToken}
          onBackupMessage={setFeedback}
        />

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
