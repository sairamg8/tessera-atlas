import { useCallback, useEffect, useRef, useState } from "react";
import { BookOpen, Cloud, CloudOff, RefreshCw, Settings, Zap } from "lucide-react";
import { App as TesseraApp } from "@tessera/module/App";
import { App as LoreweftApp } from "@loreweft/module/App";
import { GlobalSettingsModal } from "@loreweft/module/components/GlobalSettingsModal";
import { SyncModal } from "@loreweft/module/components/SyncModal";
import { useVaultStore } from "@loreweft/module/store/useVaultStore";
import {
  openAtlasUri,
  promoteActiveTesseraItemToLoreweft,
  sendActiveNoteToTessera,
  type AtlasMode
} from "./bridge/atlasBridge";
import { AtlasCommandPalette } from "./bridge/AtlasCommandPalette";
import { AtlasLogo } from "./components/AtlasLogo";
import { resolveAtlasPaneActivity, type AtlasPaneId } from "./shellPanePolicy";

const ATLAS_MODE_STORAGE_KEY = "tessera_atlas_active_mode_v1";

function loadInitialMode(): AtlasMode {
  try {
    const saved = localStorage.getItem(ATLAS_MODE_STORAGE_KEY);
    if (saved === "action" || saved === "knowledge") return saved;
  } catch {
    // Ignore storage read errors
  }
  return "action";
}

function loadInitialIsDark(): boolean {
  try {
    const unified = localStorage.getItem("tessera_atlas_theme_v1");
    if (unified === "obsidian") return true;
    if (unified === "warm") return false;
  } catch {
    // Ignore storage read errors
  }
  return false;
}

export function AtlasShell() {
  const [mode, setMode] = useState<AtlasMode>(loadInitialMode);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [globalSettingsOpen, setGlobalSettingsOpen] = useState(false);
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [manualSyncing, setManualSyncing] = useState(false);
  const [isDark, setIsDark] = useState<boolean>(loadInitialIsDark);
  const [toast, setToast] = useState<string | null>(null);
  const [activeSplitPane, setActiveSplitPane] = useState<AtlasPaneId>("action");
  const actionPaneRef = useRef<HTMLElement | null>(null);
  const knowledgePaneRef = useRef<HTMLElement | null>(null);
  const knowledgeModalHostRef = useRef<HTMLDivElement | null>(null);

  const loreSync = useVaultStore((s) => s.sync);
  const loreToken = useVaultStore((s) => s.gdriveAccessToken);
  const loreTheme = useVaultStore((s) => s.theme);
  const syncWithGoogleDrive = useVaultStore((s) => s.syncWithGoogleDrive);

  const [tesseraSyncStatus, setTesseraSyncStatus] = useState<{
    connected: boolean;
    syncing: boolean;
    lastSyncedAt: number | null;
  } | null>(() => {
    const w = window as unknown as {
      __atlasTesseraSyncStatus?: { connected: boolean; syncing: boolean; lastSyncedAt: number | null };
    };
    return w.__atlasTesseraSyncStatus ?? null;
  });

  const notify = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(id);
  }, [toast]);

  const switchMode = useCallback((next: AtlasMode) => {
    const safeNext: AtlasMode = next === "knowledge" ? "knowledge" : "action";
    const activeEl = typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;
    if (activeEl) {
      if (safeNext === "knowledge" && actionPaneRef.current?.contains(activeEl)) {
        activeEl.blur();
      } else if (
        safeNext === "action" &&
        (knowledgePaneRef.current?.contains(activeEl) || knowledgeModalHostRef.current?.contains(activeEl))
      ) {
        activeEl.blur();
      }
    }
    setMode(safeNext);
    try {
      localStorage.setItem(ATLAS_MODE_STORAGE_KEY, safeNext);
    } catch {
      // Ignore storage write errors
    }
    window.setTimeout(() => window.dispatchEvent(new Event("resize")), 40);
  }, []);

  useEffect(() => {
    const syncInert = (el: HTMLElement | null, isInert: boolean) => {
      if (!el) return;
      el.inert = isInert;
      if (isInert) {
        el.setAttribute("inert", "");
      } else {
        el.removeAttribute("inert");
      }
    };
    syncInert(actionPaneRef.current, mode === "knowledge");
    syncInert(knowledgePaneRef.current, mode === "action");
    syncInert(knowledgeModalHostRef.current, mode === "action");

    const activeEl = typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;
    if (!activeEl) return;
    if (mode === "knowledge" && actionPaneRef.current?.contains(activeEl)) {
      activeEl.blur();
    } else if (
      mode === "action" &&
      (knowledgePaneRef.current?.contains(activeEl) || knowledgeModalHostRef.current?.contains(activeEl))
    ) {
      activeEl.blur();
    }
  }, [mode]);

  // Listen for cross-app mode switches & global modal open requests
  useEffect(() => {
    const onSwitchMode = (ev: Event) => {
      const detail = (ev as CustomEvent<{ mode?: AtlasMode }>).detail;
      if (detail?.mode) switchMode(detail.mode);
    };
    const onOpenSettings = () => setGlobalSettingsOpen(true);
    const onOpenSync = () => setSyncModalOpen(true);
    const onSyncChange = () => {
      const w = window as unknown as {
        __atlasTesseraSyncStatus?: { connected: boolean; syncing: boolean; lastSyncedAt: number | null };
      };
      setTesseraSyncStatus(w.__atlasTesseraSyncStatus ?? null);
    };
    window.addEventListener("atlas:switch-mode", onSwitchMode);
    window.addEventListener("atlas:open-global-settings", onOpenSettings);
    window.addEventListener("atlas:open-sync", onOpenSync);
    window.addEventListener("atlas:sync-status-changed", onSyncChange);
    return () => {
      window.removeEventListener("atlas:switch-mode", onSwitchMode);
      window.removeEventListener("atlas:open-global-settings", onOpenSettings);
      window.removeEventListener("atlas:open-sync", onOpenSync);
      window.removeEventListener("atlas:sync-status-changed", onSyncChange);
    };
  }, [switchMode]);

  // Track unified theme polarity across Action and Knowledge
  useEffect(() => {
    const onThemeSync = (ev: Event) => {
      const detail = (ev as CustomEvent<{ source?: string; dark?: boolean }>).detail;
      if (!detail || typeof detail.dark !== "boolean") return;
      setIsDark(detail.dark);
    };
    window.addEventListener("atlas:theme-sync", onThemeSync);
    return () => window.removeEventListener("atlas:theme-sync", onThemeSync);
  }, []);

  // Global Atlas shortcuts: Ctrl/Cmd+Shift+K for unified search, Ctrl/Cmd+, for Global Settings, Alt+1/2 to switch modes
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        e.stopPropagation();
        setPaletteOpen((v) => !v);
      } else if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key === ",") {
        e.preventDefault();
        e.stopPropagation();
        setGlobalSettingsOpen((v) => !v);
      } else if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key === "1") {
        e.preventDefault();
        e.stopPropagation();
        switchMode("action");
      } else if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key === "2") {
        e.preventDefault();
        e.stopPropagation();
        switchMode("knowledge");
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [switchMode]);

  // Intercept tessera:// and loreweft:// links clicked anywhere inside notes or task descriptions
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const anchor = (e.target as HTMLElement | null)?.closest("a");
      if (!anchor) return;
      const href = anchor.getAttribute("href") ?? "";
      if (href.startsWith("tessera://") || href.startsWith("loreweft://")) {
        e.preventDefault();
        e.stopPropagation();
        openAtlasUri(href, switchMode, mode);
      }
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [mode, switchMode]);

  // Unified Android predictive back handler across Atlas Wrapper + active micro-app
  useEffect(() => {
    window.__atlasHandleBack = () => {
      if (syncModalOpen) {
        setSyncModalOpen(false);
        return true;
      }
      if (globalSettingsOpen) {
        setGlobalSettingsOpen(false);
        return true;
      }
      if (paletteOpen) {
        setPaletteOpen(false);
        return true;
      }
      if (mode === "action" && window.__tesseraHandleAndroidBack?.()) {
        return true;
      }
      if (mode === "knowledge" && window.__loreweftHandleBack?.()) {
        return true;
      }
      if (mode === "split") {
        if (activeSplitPane === "knowledge") {
          if (window.__loreweftHandleBack?.()) return true;
          if (window.__tesseraHandleAndroidBack?.()) return true;
        } else {
          if (window.__tesseraHandleAndroidBack?.()) return true;
          if (window.__loreweftHandleBack?.()) return true;
        }
      }
      return false;
    };
    return () => {
      delete window.__atlasHandleBack;
    };
  }, [mode, activeSplitPane, paletteOpen, globalSettingsOpen, syncModalOpen]);

  const isConnected = Boolean(
    loreSync.googleConnected || loreToken.trim().length > 10 || tesseraSyncStatus?.connected
  );
  const isOffline = loreSync.offline;
  const isSyncing = manualSyncing || loreSync.status === "syncing" || Boolean(tesseraSyncStatus?.syncing);
  const hasError = loreSync.status === "error" || loreSync.passphraseRequired;

  const syncDotClass = isSyncing
    ? "is-syncing"
    : isOffline
    ? "is-offline"
    : hasError
    ? "is-error"
    : isConnected
    ? "is-connected"
    : "is-disconnected";

  const handleTopBarSyncClick = async () => {
    if (isOffline) {
      setSyncModalOpen(true);
      notify("Offline mode is enabled");
      return;
    }
    if (!isConnected) {
      setSyncModalOpen(true);
      return;
    }
    if (isSyncing) return;
    setManualSyncing(true);
    try {
      const w = window as unknown as {
        __atlasSyncTessera?: () => Promise<{ ok: boolean; message: string }>;
      };
      const [lRes, tRes] = await Promise.all([
        syncWithGoogleDrive("manual"),
        w.__atlasSyncTessera ? w.__atlasSyncTessera() : Promise.resolve({ ok: true, message: "Synced" })
      ]);
      if (lRes.ok && tRes.ok) {
        notify("Synced with Google Drive");
      } else {
        notify(`Sync warning: ${!lRes.ok ? lRes.message : tRes.message}`);
      }
    } finally {
      setManualSyncing(false);
    }
  };

  const hasAtlasOverlay = paletteOpen || globalSettingsOpen || syncModalOpen;
  const { isActionActive, isKnowledgeActive } = resolveAtlasPaneActivity(
    mode,
    activeSplitPane,
    hasAtlasOverlay
  );

  return (
    <div className="atlas-shell" data-atlas-dark={isDark ? "true" : "false"}>
      <header className="atlas-bar">
        <div className="atlas-bar-left">
          <div className="atlas-brand">
            <AtlasLogo size={24} className="atlas-brand-logo" />
            <span className="atlas-brand-text">Tessera Atlas</span>
          </div>

          <nav className="atlas-mode-group" aria-label="Workspace Switcher">
            <button
              type="button"
              className={`atlas-mode-btn ${mode === "action" ? "is-active" : ""}`}
              onClick={() => switchMode("action")}
              title="Action & Focus Studio (Alt+1)"
            >
              <Zap size={14} />
              <span>Action</span>
            </button>
            <button
              type="button"
              className={`atlas-mode-btn ${mode === "knowledge" ? "is-active" : ""}`}
              onClick={() => switchMode("knowledge")}
              title="Knowledge Vault (Alt+2)"
            >
              <BookOpen size={14} />
              <span>Knowledge</span>
            </button>
          </nav>
        </div>

        <div className="atlas-bar-right">
          <button
            type="button"
            className="atlas-action-btn atlas-sync-btn"
            onClick={() => void handleTopBarSyncClick()}
            disabled={isSyncing}
            title={
              isOffline
                ? "Offline — click to open Sync Options"
                : isSyncing
                ? "Syncing with Google Drive…"
                : isConnected
                ? "Google Drive Connected — Click to Sync Now"
                : "Sign in with Google to enable sync"
            }
          >
            <span className={`atlas-sync-dot ${syncDotClass}`} aria-hidden="true" />
            {isSyncing ? (
              <RefreshCw size={13} className="atlas-spin" />
            ) : isOffline ? (
              <CloudOff size={13} />
            ) : (
              <Cloud size={13} />
            )}
            <span>
              {isSyncing ? (
                "Syncing…"
              ) : isOffline ? (
                "Offline"
              ) : isConnected ? (
                "Sync Now"
              ) : (
                <>
                  Sign in<span className="atlas-sync-extra"> with Google</span>
                </>
              )}
            </span>
          </button>

          <button
            type="button"
            className="atlas-action-btn"
            onClick={() => setGlobalSettingsOpen(true)}
            title="Global Settings (Ctrl/Cmd+,)"
            aria-label="Global Settings"
          >
            <Settings size={14} />
            <span className="atlas-action-label">Settings</span>
          </button>
        </div>
      </header>

      <main className="atlas-stage">
        <section
          ref={actionPaneRef}
          className={`atlas-pane ${mode === "knowledge" ? "is-hidden" : ""}`}
          aria-hidden={mode === "knowledge"}
          onPointerDownCapture={() => setActiveSplitPane("action")}
          onFocusCapture={() => setActiveSplitPane("action")}
        >
          <div className="atlas-scope-tessera" data-tessera-theme={isDark ? "obsidian" : "warm"}>
            <TesseraApp isActive={isActionActive} />
          </div>
        </section>

        <section
          ref={knowledgePaneRef}
          className={`atlas-pane ${mode === "action" ? "is-hidden" : ""}`}
          aria-hidden={mode === "action"}
          onPointerDownCapture={() => setActiveSplitPane("knowledge")}
          onFocusCapture={() => setActiveSplitPane("knowledge")}
        >
          <div className="atlas-scope-loreweft" data-lore-theme={loreTheme} data-theme={loreTheme}>
            <LoreweftApp isActive={isKnowledgeActive} />
          </div>
        </section>
      </main>

      <div
        ref={knowledgeModalHostRef}
        className={`atlas-scope-loreweft atlas-modal-host atlas-knowledge-modal-host${mode === "action" ? " is-hidden" : ""}`}
        hidden={mode === "action"}
        aria-hidden={mode === "action"}
        data-lore-theme={loreTheme}
        data-theme={loreTheme}
        onPointerDownCapture={() => setActiveSplitPane("knowledge")}
        onFocusCapture={() => setActiveSplitPane("knowledge")}
      />

      <div className="atlas-scope-loreweft atlas-modal-host" data-lore-theme={loreTheme} data-theme={loreTheme}>
        <GlobalSettingsModal
          open={globalSettingsOpen}
          onClose={() => setGlobalSettingsOpen(false)}
          onOpenSync={() => {
            setGlobalSettingsOpen(false);
            setSyncModalOpen(true);
          }}
        />
        <SyncModal open={syncModalOpen} onClose={() => setSyncModalOpen(false)} />
      </div>

      <AtlasCommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onSelectEntry={(entry) => openAtlasUri(entry.targetUri, switchMode, mode)}
        onSendNoteToTessera={() => sendActiveNoteToTessera({ startFocus: false, switchMode, currentMode: mode, notify })}
        onPromoteTaskToLoreweft={() => promoteActiveTesseraItemToLoreweft({ switchMode, currentMode: mode, notify })}
      />

      {toast && <div className="atlas-toast">{toast}</div>}
    </div>
  );
}
