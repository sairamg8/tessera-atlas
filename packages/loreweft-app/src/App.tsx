import { useEffect, useRef, useState } from "react";
import { atlasBus, atlasSyncCoordinator } from "@atlas/shared";
import { useAtlasNavigation } from "./hooks/useAtlasNavigation";
import { useExternalVaultChanges } from "./hooks/useExternalVaultChanges";
import { applyAtlasTheme, ATLAS_THEME_STORAGE_KEY, normalizeAtlasTheme } from "@atlas/theme";
import { Columns3, FileText, LayoutGrid, Network, Paperclip } from "lucide-react";
import { AttachmentsView } from "./components/AttachmentsView";
import { CommandPalette } from "./components/CommandPalette";
import { NoteConflictModal } from "./components/NoteConflictModal";
import { GraphView } from "./components/GraphView";
import { NoteWhiteboardBanner, useNoteModeShortcut } from "./components/NoteModeSwitch";
import { NotesBoardView } from "./components/NotesBoardView";
import { InfiniteCanvas } from "./components/InfiniteCanvas";
import { PageEditor } from "./components/PageEditor";
import { RightInspector } from "./components/RightInspector";
import { Sidebar } from "./components/Sidebar";
import { TopBar } from "./components/TopBar";
import { dispatchLoreweftBack, hasLoreweftBackHandlers } from "./lib/backStack";
import {
  getAndroidClampedFontScale,
  getDesktopGoogleAccessToken,
  syncAndroidSystemBarTheme,
  triggerAndroidHaptic,
} from "./lib/nativeVault";
import { LoreweftPaneActiveContext } from "./lib/paneActiveContext";
import { resolveLoreweftAppShortcutAction } from "./lib/paneShortcutGuards";
import { FONT_PRESET_MAP, selectLiveNotes, useVaultStore } from "./store/useVaultStore";
import type { UiScaleMode, WorkspaceMode } from "./types/vault";

declare global {
  interface Window {
    __loreweftOnOsFontScale?: (scale: number) => void;
  }
}

function resolveUiScale(mode: UiScaleMode | undefined, osFontScale: number): number {
  switch (mode) {
    case "compact":
      return 0.94;
    case "default":
      return 1;
    case "large":
      return 1.15;
    case "auto":
    default:
      return osFontScale;
  }
}

const MOBILE_TABS: Array<{ id: WorkspaceMode; label: string; icon: typeof FileText }> = [
  { id: "page", label: "Notes", icon: FileText },
  { id: "board", label: "Board", icon: Columns3 },
  { id: "canvas", label: "Canvas", icon: LayoutGrid },
  { id: "graph", label: "Graph", icon: Network },
  { id: "attachments", label: "Files", icon: Paperclip },
];

export function App({ isActive = true }: { isActive?: boolean } = {}) {
  const appShellRef = useRef<HTMLDivElement>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  useAtlasNavigation();
  useExternalVaultChanges();
  useNoteModeShortcut(isActive);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onSaveError = (e: Event) => {
      const detail = (e as CustomEvent<{ kind?: string; message?: string }>).detail;
      const kind = detail?.kind ?? "data";
      setSaveError(
        detail?.message ??
          `Couldn't save your ${kind}. Changes are kept in the recovery journal — keep the app open and export a backup.`
      );
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setSaveError(null), 10000);
    };
    window.addEventListener("loreweft:save-error", onSaveError);
    return () => {
      window.removeEventListener("loreweft:save-error", onSaveError);
      if (timer) clearTimeout(timer);
    };
  }, []);
  const {
    theme,
    typography,
    notes,
    activeMode,
    sidebarOpen,
    inspectorOpen,
    setMode,
    setSidebarOpen,
    setInspectorOpen,
    openDailyNote,
    initWorkspaces,
  } = useVaultStore();

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [osFontScale, setOsFontScale] = useState<number>(() => getAndroidClampedFontScale());
  const [isNarrow, setIsNarrow] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth <= 900 : false
  );
  const hasLiveNote = selectLiveNotes(notes).length > 0;

  useEffect(() => {
    if (typeof window === "undefined") return;
    const scopeEl = document.querySelector<HTMLElement>(".atlas-scope-loreweft");
    const mq = window.matchMedia("(max-width: 900px)");
    let wasContainerCompact = scopeEl ? scopeEl.clientWidth > 0 && scopeEl.clientWidth <= 960 : false;

    const sync = () => {
      const containerWidth = scopeEl?.clientWidth ?? 0;
      const effectiveWidth = containerWidth > 0 ? Math.min(window.innerWidth, containerWidth) : window.innerWidth;
      const compact = mq.matches || effectiveWidth <= 900;
      setIsNarrow(compact);
      const nowContainerCompact = containerWidth > 0 && containerWidth <= 960;
      if (nowContainerCompact && !wasContainerCompact) {
        setSidebarOpen(false);
        setInspectorOpen(false);
      }
      wasContainerCompact = nowContainerCompact;
    };

    sync();
    mq.addEventListener("change", sync);
    const ro = scopeEl && typeof ResizeObserver !== "undefined" ? new ResizeObserver(sync) : null;
    if (ro && scopeEl) ro.observe(scopeEl);
    return () => {
      mq.removeEventListener("change", sync);
      ro?.disconnect();
    };
  }, [setInspectorOpen, setSidebarOpen]);

  // Keep mobile/tablet drawers mutually exclusive without locking tablets or explicit shortcuts out of Canvas
  useEffect(() => {
    if (!isNarrow) return;
    if (sidebarOpen && inspectorOpen) {
      setInspectorOpen(false);
    }
  }, [isNarrow, sidebarOpen, inspectorOpen, setInspectorOpen]);

  // Auto-initialize multi-workspace registry (Desktop local vaults OR Web IndexedDB)
  useEffect(() => {
    void initWorkspaces();
  }, [initWorkspaces]);

  // Unified Atlas Sync Bridge: expose Loreweft sync status & react to shared OAuth updates
  const syncState = useVaultStore((s) => s.sync);
  const gdriveAccessToken = useVaultStore((s) => s.gdriveAccessToken);

  useEffect(() => {
    atlasBus.setAutoSyncEnabled(Boolean(useVaultStore.getState().autoSyncEnabled));
    const offAutoSync = atlasBus.on("auto-sync-changed", ({ enabled }) => {
      const store = useVaultStore.getState();
      if (store.autoSyncEnabled !== enabled) {
        store.setAutoSyncEnabled(enabled);
      }
    });
    const offActions = atlasBus.registerLoreweftActions({
      sync: () => useVaultStore.getState().syncWithGoogleDrive("manual")
    });
    return () => {
      offAutoSync();
      offActions();
    };
  }, []);

  // Automatically follow live internet reachability for Knowledge sync state
  useEffect(() => {
    let prevOffline = !atlasSyncCoordinator.getTelemetry().reachability.online;
    const syncOfflineFromReachability = (offline: boolean) => {
      atlasBus.setOffline(offline);
      useVaultStore.setState((s) => {
        const nextStatus = offline
          ? "offline"
          : s.sync.googleConnected
          ? s.sync.pendingDeltas > 0
            ? "local"
            : "synced"
          : "local";
        if (s.sync.offline === offline && s.sync.status === nextStatus) return s;
        return { sync: { ...s.sync, offline, status: nextStatus } };
      });
    };
    syncOfflineFromReachability(prevOffline);
    return atlasSyncCoordinator.subscribe((telemetry) => {
      const nextOffline = !telemetry.reachability.online;
      if (nextOffline === prevOffline) return;
      prevOffline = nextOffline;
      syncOfflineFromReachability(nextOffline);
      if (!nextOffline) {
        void useVaultStore.getState().syncWithGoogleDrive("online");
      }
    });
  }, []);

  useEffect(() => {
    atlasBus.setLoreweftSyncStatus({
      connected: Boolean(syncState.googleConnected || gdriveAccessToken.trim().length > 10),
      status: syncState.status,
      lastSyncedAt: syncState.lastSyncedAt ?? undefined,
      lastError: syncState.lastError ?? undefined,
      noteCount: selectLiveNotes(notes).length,
    });
  }, [syncState, gdriveAccessToken, notes]);

  useEffect(() => {
    return atlasBus.on("oauth-changed", (detail) => {
      if (!detail || detail.source === "loreweft") return;
      const store = useVaultStore.getState();
      if (detail.connected === false) {
        store.disconnectGoogleDrive();
        return;
      }
      if (detail.accessToken) {
        store.configureSyncCredentials(detail.accessToken, store.vaultPassphrase);
        const updated = useVaultStore.getState();
        if (updated.autoSyncEnabled && !updated.sync.offline && !updated.sync.passphraseRequired) {
          void updated.syncWithGoogleDrive("connect");
        }
        return;
      }
      if (detail.connected) {
        void getDesktopGoogleAccessToken()
          .then((tok) => {
            const latest = useVaultStore.getState();
            latest.configureSyncCredentials(tok, latest.vaultPassphrase);
            if (latest.autoSyncEnabled && !latest.sync.offline && !latest.sync.passphraseRequired) {
              void useVaultStore.getState().syncWithGoogleDrive("connect");
            }
          })
          .catch(() => {});
      }
    });
  }, []);

  // Automatic Google Drive sync & push lifecycle hooks (resume, background flush, 60s poll)
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        useVaultStore.getState().flushAutoSyncNow();
      } else if (document.visibilityState === "visible") {
        void useVaultStore.getState().syncWithGoogleDrive("resume");
      }
    };
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void useVaultStore.getState().syncWithGoogleDrive("poll");
      }
    }, 60_000);

    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearInterval(intervalId);
    };
  }, []);

  // Listen for live Android OS accessibility fontScale changes
  useEffect(() => {
    setOsFontScale(getAndroidClampedFontScale());
    window.__loreweftOnOsFontScale = (scale: number) => {
      if (Number.isFinite(scale)) {
        setOsFontScale(Math.min(1.35, Math.max(0.85, scale)));
      }
    };
    return () => {
      delete window.__loreweftOnOsFontScale;
    };
  }, []);

  // Hydrate unified Atlas theme on initial mount & listen for Action <-> Knowledge theme changes
  useEffect(() => {
    try {
      const unified = localStorage.getItem(ATLAS_THEME_STORAGE_KEY);
      if (unified === "obsidian") {
        useVaultStore.getState().setTheme("dark");
      } else if (unified === "warm") {
        useVaultStore.getState().setTheme("light");
      }
    } catch {
      // Ignore storage read errors
    }
    return atlasBus.on("theme-sync", (detail) => {
      if (!detail || detail.source === "loreweft") return;
      const next = detail.dark ? "dark" : "light";
      if (useVaultStore.getState().theme !== next) {
        useVaultStore.getState().setTheme(next);
      }
    });
  }, []);

  // Sync active theme (Soft Light | Obsidian) to document root + Android system bars
  useEffect(() => {
    const atlasTheme = normalizeAtlasTheme(theme);
    const isObsidian = atlasTheme === "obsidian";
    const normalizedTheme = isObsidian ? "dark" : "light";
    applyAtlasTheme(atlasTheme);
    try {
      localStorage.setItem(ATLAS_THEME_STORAGE_KEY, isObsidian ? "obsidian" : "warm");
    } catch {
      // Ignore storage write errors
    }
    atlasBus.emit("theme-sync", {
      source: "loreweft",
      dark: isObsidian,
      theme: normalizedTheme
    });
    syncAndroidSystemBarTheme(normalizedTheme);
  }, [theme]);

  // Sync dual-axis typography variables (UI chrome scale vs document prose scale) across all Loreweft scopes
  useEffect(() => {
    const scopeTargets = Array.from(document.querySelectorAll<HTMLElement>(".atlas-scope-loreweft"));
    const roots = scopeTargets.length > 0 ? scopeTargets : [document.documentElement];
    const preset = FONT_PRESET_MAP[typography.fontPreset];
    const resolvedUiScale = resolveUiScale(typography.uiScale, osFontScale);
    for (const root of roots) {
      root.style.setProperty("--os-font-scale", String(osFontScale));
      root.style.setProperty("--ui-scale", String(resolvedUiScale));
      root.style.setProperty("--doc-font-size", `${typography.fontSize}px`);
      root.style.setProperty("--lore-font-family", preset.cssVar);
      root.style.setProperty("--lore-tracking", preset.tracking);
      root.style.setProperty("--lore-font-size", `${typography.fontSize}px`);
      root.style.setProperty("--lore-line-height", String(typography.lineHeight));
      root.style.setProperty("--lore-measure", typography.measure);
    }
  }, [typography, osFontScale]);

  // Listen for Atlas cross-app note navigation & mobile shell header triggers
  useEffect(() => {
    const offFocus = atlasBus.on("focus-loreweft-note", (detail) => {
      if (!detail?.noteId) return;
      const store = useVaultStore.getState();
      const target = store.notes.find((n) => !n.trashedAt && n.id === detail.noteId);
      if (target) {
        store.setActiveNote(target.id, true);
      }
    });
    const offPalette = atlasBus.on("open-command-palette", (detail) => {
      if (!detail?.mode || detail.mode === "knowledge") {
        setPaletteOpen((v) => !v);
      }
    });
    const offSidebar = atlasBus.on("toggle-wiki-sidebar", () => {
      useVaultStore.getState().toggleSidebar();
    });
    const offInspector = atlasBus.on("open-wiki-inspector", () => {
      useVaultStore.getState().toggleInspector();
    });
    return () => {
      offFocus();
      offPalette();
      offSidebar();
      offInspector();
    };
  }, []);

  // Android Predictive Back Stack:
  // Foreground app modals -> active view/editor popovers -> mobile drawer -> secondary tab -> moveTaskToBack
  useEffect(() => {
    if (typeof window !== "undefined") {
      const isNarrowViewport = window.innerWidth <= 900;
      const canHandle = Boolean(
        paletteOpen ||
          hasLoreweftBackHandlers() ||
          (isNarrowViewport && (sidebarOpen || inspectorOpen)) ||
          activeMode !== "page"
      );
      (window as unknown as { __atlasLoreweftCanBack?: boolean }).__atlasLoreweftCanBack = canHandle;
      window.dispatchEvent(new Event("atlas:back-state-changed"));
    }
  }, [paletteOpen, sidebarOpen, inspectorOpen, activeMode]);

  useEffect(() => {
    return atlasBus.registerLoreweftActions({
      handleBack: () => {
        if (paletteOpen) {
          setPaletteOpen(false);
          return true;
        }

        if (dispatchLoreweftBack()) return true;

        const backEvt = new CustomEvent("loreweft:back", { cancelable: true });
        window.dispatchEvent(backEvt);
        if (backEvt.defaultPrevented) return true;

        const isNarrowViewport = typeof window !== "undefined" && window.innerWidth <= 900;
        if (isNarrowViewport && (sidebarOpen || inspectorOpen)) {
          setSidebarOpen(false);
          setInspectorOpen(false);
          return true;
        }
        if (activeMode !== "page") {
          setMode("page");
          return true;
        }
        return false;
      }
    });
  }, [
    paletteOpen,
    sidebarOpen,
    inspectorOpen,
    activeMode,
    setSidebarOpen,
    setInspectorOpen,
    setMode,
  ]);

  // 1:1 Pointer Drag Gesture Tracking for Mobile Sidebar & Inspector Drawers
  useEffect(() => {
    if (!isNarrow) return;

    const attachSwipe = (
      selector: ".sidebar" | ".inspector",
      direction: -1 | 1,
      onDismiss: () => void
    ) => {
      const el = document.querySelector<HTMLElement>(selector);
      if (!el) return undefined;

      let startX = 0;
      let startY = 0;
      let startTime = 0;
      let activePointerId: number | null = null;
      let dragging = false;
      let cancelled = false;
      let currentDx = 0;
      let crossedThreshold = false;
      let timerId: number | null = null;

      const resetStyles = () => {
        el.style.transition = "";
        el.style.transform = "";
      };

      const isInteractiveSwipeTarget = (target: EventTarget | null) => {
        if (!(target instanceof Element)) return false;
        return Boolean(
          target.closest(
            'button, a, input, select, textarea, [role="button"], [contenteditable="true"], .lw-note-actions, .lw-folder-actions, .lw-note-more, .lw-folder-more'
          )
        );
      };

      const onPointerDown = (e: PointerEvent) => {
        if (e.pointerType === "mouse" || !e.isPrimary) return;
        if (isInteractiveSwipeTarget(e.target)) {
          activePointerId = null;
          startTime = 0;
          dragging = false;
          cancelled = false;
          return;
        }
        activePointerId = e.pointerId;
        startX = e.clientX;
        startY = e.clientY;
        startTime = performance.now();
        dragging = false;
        cancelled = false;
        currentDx = 0;
        crossedThreshold = false;
      };

      const onPointerMove = (e: PointerEvent) => {
        if (
          e.pointerType === "mouse" ||
          e.pointerId !== activePointerId ||
          startTime === 0 ||
          cancelled
        ) {
          return;
        }
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (!dragging) {
          // Cancel swipe tracking if user starts scrolling vertically
          if (Math.abs(dy) > 16 && Math.abs(dy) > Math.abs(dx)) {
            cancelled = true;
            activePointerId = null;
            startTime = 0;
            return;
          }
          // Require deliberate horizontal swipe intent in the dismiss direction
          if (Math.abs(dx) < 24 || Math.abs(dx) <= Math.abs(dy) * 1.5) return;
          if (dx * direction <= 0) return;
          dragging = true;
          el.style.transition = "none";
        }
        const clamped = direction < 0 ? Math.min(0, dx) : Math.max(0, dx);
        currentDx = clamped;
        el.style.transform = `translate3d(${clamped}px, 0, 0)`;

        const width = el.offsetWidth || 260;
        const nowCrossed = Math.abs(clamped) >= width * 0.35;
        if (nowCrossed && !crossedThreshold) {
          crossedThreshold = true;
          triggerAndroidHaptic("tick");
        } else if (!nowCrossed) {
          crossedThreshold = false;
        }
      };

      const onPointerEnd = (e: PointerEvent) => {
        if (activePointerId !== null && e.pointerId !== activePointerId) return;
        const wasCancelled = e.type === "pointercancel" || cancelled;
        activePointerId = null;
        cancelled = false;
        if (startTime === 0) return;
        const elapsed = Math.max(1, performance.now() - startTime);
        const velocity = Math.abs(currentDx) / elapsed;
        startTime = 0;
        if (!dragging) return;
        dragging = false;

        const width = el.offsetWidth || 260;
        if (!wasCancelled && (Math.abs(currentDx) >= width * 0.35 || (Math.abs(currentDx) >= 48 && velocity > 0.45))) {
          el.style.transition = "transform var(--ease-exit)";
          el.style.transform = `translate3d(${direction * width}px, 0, 0)`;
          timerId = window.setTimeout(() => {
            timerId = null;
            resetStyles();
            onDismiss();
          }, 190);
        } else {
          el.style.transition = "transform var(--ease-fast-spatial-std)";
          el.style.transform = "translate3d(0, 0, 0)";
          timerId = window.setTimeout(() => {
            timerId = null;
            resetStyles();
          }, 280);
        }
      };

      el.addEventListener("pointerdown", onPointerDown, { passive: true });
      el.addEventListener("pointermove", onPointerMove, { passive: true });
      el.addEventListener("pointerup", onPointerEnd);
      el.addEventListener("pointercancel", onPointerEnd);

      return () => {
        if (timerId !== null) window.clearTimeout(timerId);
        el.removeEventListener("pointerdown", onPointerDown);
        el.removeEventListener("pointermove", onPointerMove);
        el.removeEventListener("pointerup", onPointerEnd);
        el.removeEventListener("pointercancel", onPointerEnd);
        resetStyles();
      };
    };

    const cleanups: Array<(() => void) | undefined> = [];
    if (sidebarOpen) {
      cleanups.push(attachSwipe(".sidebar", -1, () => setSidebarOpen(false)));
    }
    if (inspectorOpen) {
      cleanups.push(attachSwipe(".inspector", 1, () => setInspectorOpen(false)));
    }
    return () => {
      for (const fn of cleanups) fn?.();
    };
  }, [isNarrow, sidebarOpen, inspectorOpen, setSidebarOpen, setInspectorOpen]);

  // Desktop keyboard shortcuts
  useEffect(() => {
    if (!isActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const action = resolveLoreweftAppShortcutAction(
        isActive,
        e,
        activeMode,
        document.activeElement,
        appShellRef.current
      );
      if (action === "escape") {
        setPaletteOpen(false);
        if (isNarrow) {
          setInspectorOpen(false);
          setSidebarOpen(false);
        }
      } else if (action === "toggle_palette") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (action === "open_daily_note") {
        e.preventDefault();
        openDailyNote();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isActive, openDailyNote, activeMode]);

  return (
    <LoreweftPaneActiveContext.Provider value={isActive}>
      <div ref={appShellRef} className="app-shell">
        {saveError ? (
          <div
            role="alert"
            onClick={() => setSaveError(null)}
            style={{ position: "fixed", bottom: 16, left: "50%", transform: "translateX(-50%)", zIndex: 99999, background: "#b3261e", color: "#fff", padding: "10px 16px", borderRadius: 8, maxWidth: "90vw", cursor: "pointer", fontSize: 13 }}
          >
            {saveError}
          </div>
        ) : null}
      <TopBar onOpenPalette={() => setPaletteOpen(true)} />

      <div className="workspace-body">
        {sidebarOpen && (
          <>
            <div className="drawer-backdrop" onClick={() => setSidebarOpen(false)} />
            <Sidebar />
          </>
        )}

        <main className="main-stage">
          {activeMode === "page" && <PageEditor />}
          {activeMode === "canvas" && <InfiniteCanvas />}
          {activeMode === "canvas" && <NoteWhiteboardBanner />}
          {activeMode === "board" && <NotesBoardView />}
          {activeMode === "graph" && <GraphView />}
          {activeMode === "attachments" && <AttachmentsView />}
        </main>

        {inspectorOpen && hasLiveNote && (
          <>
            {!sidebarOpen && (
              <div className="drawer-backdrop" onClick={() => setInspectorOpen(false)} />
            )}
            <RightInspector />
          </>
        )}
      </div>

      {/* Android / Mobile Bottom Navigation Bar (shown on <= 768px) */}
      <nav className="mobile-bottom-nav" aria-label="Mobile Navigation">
        {MOBILE_TABS.map((t) => {
          const Icon = t.icon;
          const active = activeMode === t.id;
          return (
            <button
              key={t.id}
              className={`mobile-nav-btn ${active ? "active" : ""}`}
              onClick={() => {
                triggerAndroidHaptic("tick");
                setMode(t.id);
              }}
            >
              <span className="mobile-nav-pill">
                <Icon size={22} />
              </span>
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onOpenSync={() => atlasBus.emit("open-sync")}
        onOpenSettings={() => atlasBus.emit("open-global-settings")}
      />
      <NoteConflictModal />
      </div>
    </LoreweftPaneActiveContext.Provider>
  );
}
