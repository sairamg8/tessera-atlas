import { useCallback, useEffect, useRef, useState } from "react";
import { Activity, CheckSquare, BookOpen, Cloud, CloudOff, Command, Menu, RefreshCw, Search, Settings } from "lucide-react";
import {
  atlasBus,
  atlasSyncCoordinator,
  type SyncLogEntry,
  type SyncSourceProgress,
  type TesseraSyncStatus
} from "@atlas/shared";
import { applyAtlasTheme } from "@atlas/theme";
import { App as TesseraApp } from "@tessera/module/App";
import { App as LoreweftApp } from "@loreweft/module/App";
import { GlobalSettingsModal } from "@loreweft/module/components/GlobalSettingsModal";
import { SyncModal } from "@loreweft/module/components/SyncModal";
import { selectLiveNotes, useVaultStore } from "@loreweft/module/store/useVaultStore";
import {
  openAtlasUri,
  promoteActiveTesseraItemToLoreweft,
  sendActiveNoteToTessera,
  type AtlasMode
} from "./bridge/atlasBridge";
import { AtlasCommandPalette } from "./bridge/AtlasCommandPalette";
import { AtlasLogo } from "./components/AtlasLogo";
import { NavRail } from "./components/NavRail";
import { GlobalFocusActivityModal } from "./components/GlobalFocusActivityModal";
import { SyncCliModal } from "./components/SyncCliModal";
import { ErrorPopups } from "./components/ErrorPopups";
import {
  ATLAS_MODE_STORAGE_KEY,
  dispatchAtlasBack,
  loadInitialIsDark,
  loadInitialMode,
  normalizeNextMode,
  parseThemeSyncDetail
} from "./shellContract";
import { resolveAtlasPaneActivity, type AtlasPaneId } from "./shellPanePolicy";

export function AtlasShell() {
  const [mode, setMode] = useState<AtlasMode>(() => loadInitialMode());
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [globalSettingsOpen, setGlobalSettingsOpen] = useState(false);
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [syncCliOpen, setSyncCliOpen] = useState(false);
  const [focusActivityOpen, setFocusActivityOpen] = useState(false);
  const [manualSyncing, setManualSyncing] = useState(false);
  const [syncLogs, setSyncLogs] = useState<SyncLogEntry[]>(() => atlasBus.getSyncLogs());
  const [syncProgress, setSyncProgress] = useState<SyncSourceProgress[]>(() => atlasBus.getSyncProgress());
  const [isDark, setIsDark] = useState<boolean>(() => loadInitialIsDark());
  const [toast, setToast] = useState<string | null>(null);
  const [toastSeq, setToastSeq] = useState(0);
  const [activeSplitPane, setActiveSplitPane] = useState<AtlasPaneId>("action");
  const actionPaneRef = useRef<HTMLElement | null>(null);
  const knowledgePaneRef = useRef<HTMLElement | null>(null);
  const knowledgeModalHostRef = useRef<HTMLDivElement | null>(null);

  const loreSync = useVaultStore((s) => s.sync);
  const loreNotes = useVaultStore((s) => s.notes);
  const lorePendingConflicts = useVaultStore((s) => s.pendingNoteConflicts);
  const loreAutoSyncEnabled = useVaultStore((s) => s.autoSyncEnabled);
  const loreToken = useVaultStore((s) => s.gdriveAccessToken);
  const syncWithGoogleDrive = useVaultStore((s) => s.syncWithGoogleDrive);
  const atlasTheme = isDark ? "obsidian" : "light";

  useEffect(() => {
    applyAtlasTheme(atlasTheme);
  }, [atlasTheme]);

  const [tesseraSyncStatus, setTesseraSyncStatus] = useState<TesseraSyncStatus | null>(() =>
    atlasBus.getTesseraSyncStatus()
  );
  const [isOffline, setIsOffline] = useState<boolean>(
    () => !atlasSyncCoordinator.getTelemetry().reachability.online
  );

  useEffect(() => {
    return atlasSyncCoordinator.subscribe((snap) => {
      setIsOffline(!snap.reachability.online);
    });
  }, []);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    setToastSeq((n) => n + 1); // re-arms the dismiss timer when the same message repeats
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(id);
  }, [toast, toastSeq]);

  const switchMode = useCallback((next: AtlasMode) => {
    const safeNext = normalizeNextMode(next);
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
    if (
      atlasBus.isAutoSyncEnabled() &&
      atlasSyncCoordinator.getTelemetry().reachability.online &&
      !loreSync.offline &&
      (loreSync.googleConnected || loreToken.trim().length > 10 || tesseraSyncStatus?.connected)
    ) {
      if (safeNext === "knowledge" || safeNext === "split") {
        atlasSyncCoordinator.notifyTabActivated("knowledge");
        void syncWithGoogleDrive("resume");
      }
      if (safeNext === "action" || safeNext === "split") {
        atlasSyncCoordinator.notifyTabActivated("action");
        void atlasBus.syncTessera({ silent: true });
      }
    }
  }, [loreSync.offline, loreSync.googleConnected, loreToken, tesseraSyncStatus?.connected, syncWithGoogleDrive]);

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
    const offSwitch = atlasBus.on("switch-mode", (detail) => {
      if (detail?.mode) switchMode(detail.mode);
    });
    const offOpenSettings = atlasBus.on("open-global-settings", () => setGlobalSettingsOpen(true));
    const offOpenSync = atlasBus.on("open-sync", () => setSyncModalOpen(true));
    const offOpenSyncCli = atlasBus.on("open-sync-cli", () => setSyncCliOpen(true));
    const offSyncChange = atlasBus.on("sync-status-changed", () => {
      setTesseraSyncStatus(atlasBus.getTesseraSyncStatus());
    });
    const offSyncLogs = atlasBus.on("sync-log-updated", () => {
      setSyncLogs(atlasBus.getSyncLogs());
      setSyncProgress(atlasBus.getSyncProgress());
    });
    return () => {
      offSwitch();
      offOpenSettings();
      offOpenSync();
      offOpenSyncCli();
      offSyncChange();
      offSyncLogs();
    };
  }, [switchMode]);

  useEffect(() => {
    const win = window as unknown as {
      __tesseraOnNotificationTap?: () => void;
      TesseraAndroid?: { consumePendingNotificationTap?: () => boolean };
    };
    win.__tesseraOnNotificationTap = () => {
      switchMode("action");
      window.dispatchEvent(new Event("tessera:notification-tapped"));
    };
    if (win.TesseraAndroid?.consumePendingNotificationTap?.()) {
      win.__tesseraOnNotificationTap();
    }
    return () => {
      if (win.__tesseraOnNotificationTap) delete win.__tesseraOnNotificationTap;
    };
  }, [switchMode]);

  // Mobile browser virtual keyboard (.atlas-ime-open) fallback using visualViewport + focus tracking
  useEffect(() => {
    if (typeof window === "undefined") return;
    const isEditable = (el: Element | null) => {
      if (!el || !(el instanceof HTMLElement)) return false;
      const tag = el.tagName;
      if (tag === "TEXTAREA") return true;
      if (tag === "INPUT") {
        const type = (el as HTMLInputElement).type;
        return !["checkbox", "radio", "button", "submit", "range", "color", "file"].includes(type);
      }
      return el.isContentEditable;
    };
    let portraitBase = window.innerHeight >= window.innerWidth ? window.innerHeight : 0;
    let landscapeBase = window.innerWidth > window.innerHeight ? window.innerHeight : 0;
    const syncImeClass = () => {
      if ("__TAURI_INTERNALS__" in window && /android/i.test(navigator.userAgent)) return;
      const vv = window.visualViewport;
      const scale = vv?.scale ?? 1;
      const isLandscape = window.innerWidth > window.innerHeight;
      const effectiveH = Math.min(vv ? vv.height : window.innerHeight, window.innerHeight);
      if (scale <= 1.05) {
        if (isLandscape) {
          if (effectiveH > landscapeBase) landscapeBase = effectiveH;
        } else if (effectiveH > portraitBase) {
          portraitBase = effectiveH;
        }
      }
      const baseline = isLandscape ? landscapeBase : portraitBase;
      const shrunk = baseline > 0 && scale <= 1.05 && effectiveH < baseline * 0.78;
      const open = shrunk && isEditable(document.activeElement);
      document.documentElement.classList.toggle("atlas-ime-open", open);
    };
    const onFocusOut = () => window.setTimeout(syncImeClass, 60);
    window.visualViewport?.addEventListener("resize", syncImeClass);
    window.addEventListener("resize", syncImeClass);
    document.addEventListener("focusin", syncImeClass);
    document.addEventListener("focusout", onFocusOut);
    return () => {
      window.visualViewport?.removeEventListener("resize", syncImeClass);
      window.removeEventListener("resize", syncImeClass);
      document.removeEventListener("focusin", syncImeClass);
      document.removeEventListener("focusout", onFocusOut);
      document.documentElement.classList.remove("atlas-ime-open");
    };
  }, []);

  // Track unified theme polarity across Action and Knowledge
  useEffect(() => {
    return atlasBus.on("theme-sync", (detail) => {
      const nextDark = parseThemeSyncDetail(detail);
      if (nextDark === null) return;
      setIsDark(nextDark);
    });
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
      } else if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === "1" || e.code === "Digit1")) {
        e.preventDefault();
        e.stopPropagation();
        switchMode("action");
      } else if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === "2" || e.code === "Digit2")) {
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
    window.__atlasHandleBack = () =>
      dispatchAtlasBack(
        {
          focusActivityOpen,
          syncCliOpen,
          syncModalOpen,
          globalSettingsOpen,
          paletteOpen,
          mode,
          activeSplitPane
        },
        {
          closeFocusActivity: () => setFocusActivityOpen(false),
          closeSyncCli: () => setSyncCliOpen(false),
          closeSyncModal: () => setSyncModalOpen(false),
          closeGlobalSettings: () => setGlobalSettingsOpen(false),
          closePalette: () => setPaletteOpen(false),
          handleTesseraBack: () => atlasBus.handleTesseraBack(),
          handleLoreweftBack: () => atlasBus.handleLoreweftBack()
        }
      );

    const syncPredictiveBackState = () => {
      const w = window as unknown as {
        LoreweftAndroid?: { setCanHandleBack?: (canHandle: boolean) => void };
        __atlasTesseraCanBack?: boolean;
        __atlasLoreweftCanBack?: boolean;
      };
      if (!w.LoreweftAndroid?.setCanHandleBack) return;
      const domOverlays = Boolean(
        document.querySelector(
          ".atlas-focus-portal-host :is(.conflict-resolver-backdrop, .app-dialog-backdrop, .focus-complete-backdrop, .android-sheet-backdrop, .focus-popover-backdrop), .popover-menu, .wb-drawer-backdrop"
        )
      );
      const paneCanBack =
        mode === "action"
          ? Boolean(w.__atlasTesseraCanBack)
          : mode === "knowledge"
          ? Boolean(w.__atlasLoreweftCanBack)
          : Boolean(w.__atlasTesseraCanBack || w.__atlasLoreweftCanBack);
      const canHandle = Boolean(
        focusActivityOpen ||
          syncCliOpen ||
          syncModalOpen ||
          globalSettingsOpen ||
          paletteOpen ||
          domOverlays ||
          paneCanBack
      );
      w.LoreweftAndroid.setCanHandleBack(canHandle);
    };

    syncPredictiveBackState();
    const onClickSync = () => window.requestAnimationFrame(syncPredictiveBackState);
    window.addEventListener("atlas:back-state-changed", syncPredictiveBackState);
    document.addEventListener("click", onClickSync, true);
    return () => {
      window.removeEventListener("atlas:back-state-changed", syncPredictiveBackState);
      document.removeEventListener("click", onClickSync, true);
      delete window.__atlasHandleBack;
    };
  }, [mode, activeSplitPane, paletteOpen, globalSettingsOpen, syncModalOpen, syncCliOpen, focusActivityOpen]);

  const isConnected = Boolean(
    loreSync.googleConnected || loreToken.trim().length > 10 || tesseraSyncStatus?.connected
  );
  const isSyncing = manualSyncing || loreSync.status === "syncing" || Boolean(tesseraSyncStatus?.syncing);
  const actionConflictCount = tesseraSyncStatus?.conflictCount ?? 0;
  const loreConflictCount = lorePendingConflicts.length;
  const totalConflictCount = actionConflictCount + loreConflictCount;

  useEffect(() => {
    if (totalConflictCount === 0) {
      atlasBus.clearConflictSyncLogs("atlas");
    }
  }, [totalConflictCount]);
  const hasError =
    loreSync.status === "error" ||
    loreSync.passphraseRequired ||
    Boolean(tesseraSyncStatus?.error) ||
    totalConflictCount > 0;

  const syncDotClass = isSyncing
    ? "is-syncing"
    : isOffline
    ? "is-offline"
    : hasError
    ? "is-error"
    : isConnected
    ? "is-connected"
    : "is-disconnected";

  const runUnifiedSync = useCallback(async () => {
    let currentlyOffline = isOffline;
    if (currentlyOffline) {
      const onlineNow = await atlasSyncCoordinator.refreshReachability(true);
      currentlyOffline = !onlineNow;
      setIsOffline(currentlyOffline);
    }
    if (currentlyOffline) {
      atlasBus.appendSyncLog({
        source: "atlas",
        level: "warn",
        message: "No internet connection — changes are queued locally and will sync automatically when back online."
      });
      return;
    }
    if (!isConnected) {
      atlasBus.appendSyncLog({
        source: "atlas",
        level: "warn",
        message: "Google Drive is not connected — sign in via Sync Options."
      });
      return;
    }
    if (isSyncing) return;

    setManualSyncing(true);
    atlasBus.appendSyncLog({
      source: "atlas",
      level: "info",
      message: "Starting manual Google Drive sync (Action + Knowledge)…"
    });
    try {
      const [lRes, tRes] = await Promise.all([
        syncWithGoogleDrive("manual"),
        atlasBus.syncTessera().then((r) => r ?? { ok: true, message: "Synced" })
      ]);
      if (lRes.ok && tRes.ok) {
        atlasBus.appendSyncLog({
          source: "atlas",
          level: "success",
          message: "All sync jobs completed successfully.",
          detail: `Knowledge: ${lRes.message} · Action: ${tRes.message}`
        });
      } else if (!lRes.ok && !tRes.ok) {
        atlasBus.appendSyncLog({
          source: "atlas",
          level: "error",
          message: "Sync completed with errors in Action and Knowledge.",
          detail: `Knowledge: ${lRes.message} · Action: ${tRes.message}`
        });
      } else {
        atlasBus.appendSyncLog({
          source: "atlas",
          level: "warn",
          message: !lRes.ok ? `Knowledge error: ${lRes.message}` : `Action issue: ${tRes.message}`,
          detail: `Knowledge: ${lRes.message} · Action: ${tRes.message}`
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      atlasBus.appendSyncLog({
        source: "atlas",
        level: "error",
        message: "Unexpected sync failure",
        detail: msg
      });
    } finally {
      setManualSyncing(false);
    }
  }, [isOffline, isConnected, isSyncing, syncWithGoogleDrive]);

  const handleTopBarSyncClick = () => {
    if (!isConnected) {
      setSyncModalOpen(true);
      return;
    }
    setSyncCliOpen(true);
    if (!isSyncing) {
      void runUnifiedSync();
    }
  };

  const hasAtlasOverlay = paletteOpen || globalSettingsOpen || syncModalOpen || syncCliOpen || focusActivityOpen;
  const { isActionActive, isKnowledgeActive } = resolveAtlasPaneActivity(
    mode,
    activeSplitPane,
    hasAtlasOverlay
  );

  return (
    <div className="atlas-shell" data-atlas-theme={atlasTheme}>
      <NavRail
        mode={mode === "split" ? "action" : mode}
        onSwitchMode={switchMode}
        onSearch={() => setPaletteOpen(true)}
        onSync={handleTopBarSyncClick}
        onSettings={() => setGlobalSettingsOpen(true)}
        syncing={isSyncing}
        offline={isOffline}
        syncDot={syncDotClass}
        syncLabel={
          isOffline
            ? "Offline: open Sync Console"
            : isSyncing
            ? "Syncing with Google Drive"
            : isConnected
            ? "Google Drive connected: sync now"
            : "Sign in with Google to enable sync"
        }
      />
      <header className="atlas-bar">
        <div className="atlas-bar-left">
          {mode === "knowledge" && (
            <button
              type="button"
              className="atlas-action-btn atlas-icon-only atlas-mobile-wiki-menu"
              onClick={() => atlasBus.emit("toggle-wiki-sidebar")}
              title="Toggle Wiki Sidebar"
              aria-label="Toggle Wiki Sidebar"
            >
              <Menu size={16} />
            </button>
          )}
          <div className={`atlas-brand ${mode === "knowledge" ? "is-hidden-mobile-wiki" : ""}`}>
            <AtlasLogo size={32} className="atlas-brand-logo" />
            <span className="atlas-brand-text">Tessera Atlas</span>
          </div>

          <nav className="atlas-mode-group" aria-label="Workspace Switcher">
            <button
              type="button"
              className={`atlas-mode-btn ${mode === "action" ? "is-active" : ""}`}
              onClick={() => switchMode("action")}
              title="Todos & Focus Studio (Alt+1)"
            >
              <CheckSquare size={14} />
              <span>Todos</span>
            </button>
            <button
              type="button"
              className={`atlas-mode-btn ${mode === "knowledge" ? "is-active" : ""}`}
              onClick={() => switchMode("knowledge")}
              title="Wiki & Knowledge Vault (Alt+2)"
            >
              <BookOpen size={14} />
              <span>Wiki</span>
            </button>
          </nav>
        </div>

        <div className="atlas-bar-right">
          <button
            type="button"
            className="atlas-action-btn atlas-icon-only atlas-mobile-search-btn"
            onClick={() => atlasBus.emit("open-command-palette", { mode })}
            title="Search & Jump (Ctrl/Cmd+K)"
            aria-label="Search & Jump"
          >
            <Search size={15} />
          </button>

          <button
            type="button"
            className="atlas-action-btn atlas-icon-only atlas-hide-mobile"
            onClick={() => setPaletteOpen(true)}
            title="Unified Search & Bridge (Ctrl/Cmd+Shift+K)"
            aria-label="Unified Search and Bridge"
          >
            <Command size={15} />
          </button>

          <button
            type="button"
            className="atlas-action-btn atlas-icon-only atlas-hide-mobile"
            onClick={() => setFocusActivityOpen(true)}
            title="Focus Activity"
            aria-label="Focus Activity"
          >
            <Activity size={15} />
          </button>

          <button
            type="button"
            className="atlas-action-btn atlas-icon-only atlas-sync-btn"
            onClick={handleTopBarSyncClick}
            title={
              isOffline
                ? "Offline — click to open Sync Console"
                : isSyncing
                ? "Syncing with Google Drive — click to view live log"
                : isConnected
                ? "Google Drive Connected — Click to Sync & View Log"
                : "Sign in with Google to enable sync"
            }
            aria-label={
              isOffline
                ? "Offline — Open Sync Console"
                : isSyncing
                ? "Syncing with Google Drive"
                : isConnected
                ? "Sync with Google Drive"
                : "Sign in with Google to enable sync"
            }
          >
            <span className={`atlas-sync-dot ${syncDotClass}`} aria-hidden="true" />
            {isSyncing ? (
              <RefreshCw size={15} className="atlas-spin" />
            ) : isOffline ? (
              <CloudOff size={15} />
            ) : (
              <Cloud size={15} />
            )}
          </button>

          <button
            type="button"
            className="atlas-action-btn atlas-icon-only"
            onClick={() => setGlobalSettingsOpen(true)}
            title="Global Settings (Ctrl/Cmd+,)"
            aria-label="Global Settings"
          >
            <Settings size={15} />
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
          <div className="atlas-scope-tessera">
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
          <div className="atlas-scope-loreweft">
            <LoreweftApp isActive={isKnowledgeActive} />
          </div>
        </section>
      </main>

      <div
        ref={knowledgeModalHostRef}
        className={`atlas-scope-loreweft atlas-modal-host atlas-knowledge-modal-host${mode === "action" ? " is-hidden" : ""}`}
        hidden={mode === "action"}
        aria-hidden={mode === "action"}
        onPointerDownCapture={() => setActiveSplitPane("knowledge")}
        onFocusCapture={() => setActiveSplitPane("knowledge")}
      />

      <div className="atlas-scope-tessera atlas-focus-portal-host" />

      <div className="atlas-scope-loreweft atlas-modal-host atlas-shell-modal-host">
        <GlobalSettingsModal
          open={globalSettingsOpen}
          onClose={() => setGlobalSettingsOpen(false)}
          onOpenSync={() => {
            setGlobalSettingsOpen(false);
            setSyncModalOpen(true);
          }}
        />
        <SyncModal open={syncModalOpen} onClose={() => setSyncModalOpen(false)} />
        <SyncCliModal
          open={syncCliOpen}
          isSyncing={isSyncing}
          isConnected={isConnected}
          isOffline={isOffline}
          hasError={hasError}
          autoSyncEnabled={loreAutoSyncEnabled}
          logs={syncLogs}
          progress={syncProgress}
          actionItemCount={tesseraSyncStatus?.itemCount ?? 0}
          knowledgeNoteCount={selectLiveNotes(loreNotes).length}
          knowledgePendingDeltas={loreSync.pendingDeltas}
          conflictCount={totalConflictCount}
          lastSyncedAt={Math.max(loreSync.lastSyncedAt ?? 0, tesseraSyncStatus?.lastSyncedAt ?? 0) || null}
          onRunSync={() => void runUnifiedSync()}
          onResolveConflicts={() => {
            setSyncCliOpen(false);
            switchMode(actionConflictCount > 0 ? "action" : "knowledge");
          }}
          onClearLogs={() => atlasBus.clearSyncLogs()}
          onOpenSyncOptions={() => {
            setSyncCliOpen(false);
            setSyncModalOpen(true);
          }}
          onClose={() => setSyncCliOpen(false)}
        />
        <GlobalFocusActivityModal
          open={focusActivityOpen}
          onClose={() => setFocusActivityOpen(false)}
          onSelectTask={(itemId) => openAtlasUri(`tessera://item/${encodeURIComponent(itemId)}`, switchMode, mode)}
        />
      </div>

      <AtlasCommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onSelectEntry={(entry) => openAtlasUri(entry.targetUri, switchMode, mode)}
        onSendNoteToTessera={() => sendActiveNoteToTessera({ startFocus: false, switchMode, currentMode: mode, notify })}
        onPromoteTaskToLoreweft={() => promoteActiveTesseraItemToLoreweft({ switchMode, currentMode: mode, notify })}
      />

      <ErrorPopups />
      {toast && (
        <div className="atlas-toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
