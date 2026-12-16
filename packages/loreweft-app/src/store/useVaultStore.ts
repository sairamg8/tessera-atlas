import { create } from "zustand";
import { persist } from "zustand/middleware";
import { atlasBus } from "@atlas/shared";
import { createAttachmentsSlice } from "./slices/attachmentsSlice";
import { createCanvasSlice } from "./slices/canvasSlice";
import { createCollectionsSlice } from "./slices/collectionsSlice";
import { createNotesSlice } from "./slices/notesSlice";
import { createSyncSlice } from "./slices/syncSlice";
import { createWorkspaceSlice } from "./slices/workspaceSlice";
import {
  DEFAULT_TYPOGRAPHY,
  DEFAULT_WORKSPACE,
  DEMO_CANVAS_EDGE_IDS,
  DEMO_CANVAS_NODE_IDS,
  DEMO_NOTE_IDS,
  FONT_PRESET_MAP,
  MAX_FOLDER_DEPTH,
  STATUS_ORDER,
  THEME_OPTIONS,
  WORKSPACE_ACCENT_COLORS,
  WORKSPACE_ICONS,
  makeDefaultBoard,
  makeDefaultCollections,
} from "./vaultConstants";
import { isDemoNoteItem, normalizeFolderPath, selectLiveNotes } from "./vaultHelpers";
import { flushAllPendingWrites } from "./vaultPersistence";
import type { VaultStore } from "./vaultTypes";

export {
  DEMO_CANVAS_EDGE_IDS,
  DEMO_CANVAS_NODE_IDS,
  DEMO_NOTE_IDS,
  FONT_PRESET_MAP,
  MAX_FOLDER_DEPTH,
  STATUS_ORDER,
  THEME_OPTIONS,
  WORKSPACE_ACCENT_COLORS,
  WORKSPACE_ICONS,
  flushAllPendingWrites,
  isDemoNoteItem,
  normalizeFolderPath,
  selectLiveNotes,
};

export const useVaultStore = create<VaultStore>()(
  persist(
    (set, get) => ({
      workspaces: [DEFAULT_WORKSPACE],
      activeWorkspaceId: DEFAULT_WORKSPACE.id,
      workspacesReady: false,
      demoDataCleared: true,

      notes: [],
      deletedNotes: {},
      resetAt: null,
      folders: ["Inbox"],
      checkpoints: [],
      attachments: [],
      activeNoteId: "",
      lastActiveNoteByWorkspace: {},
      activeMode: "page",
      theme: "light",
      typography: DEFAULT_TYPOGRAPHY,
      newNoteMode: "page",
      codeLineNumbers: false,
      setCodeLineNumbers: (on) => set({ codeLineNumbers: on }),
      sidebarOpen: typeof window !== "undefined" ? window.innerWidth > 900 : true,
      // Closed by default: an empty/new note should not open with three columns.
      inspectorOpen: false,
      activeTagFilter: null,
      canvasNodes: [],
      canvasEdges: [],
      canvasBoards: [makeDefaultBoard("board_main")],
      activeCanvasBoardId: "board_main",
      canvasHistoryPast: [],
      canvasHistoryFuture: [],
      savedCollections: makeDefaultCollections(),
      autoSyncEnabled: true,
      diskVaultPath: null,
      gdriveAccessToken: "",
      vaultPassphrase: "",
      pendingNoteConflicts: [],
      sync: {
        offline: false,
        autoSyncEnabled: true,
        status: "local",
        pendingDeltas: 0,
        lastSyncedAt: null,
        googleConnected: false,
        passphraseConfigured: false,
        remoteEncrypted: false,
        passphraseRequired: false,
      },

      setTheme: (theme) =>
        set({
          theme: theme === "dark" || theme === "comfort-dark" ? "dark" : "light",
        }),
      setMode: (activeMode) => set({ activeMode }),
      setActiveNote: (id, switchToPage = false) =>
        set((s) => ({
          activeNoteId: id,
          lastActiveNoteByWorkspace: id
            ? { ...(s.lastActiveNoteByWorkspace ?? {}), [s.activeWorkspaceId]: id }
            : s.lastActiveNoteByWorkspace,
          activeMode: switchToPage ? "page" : s.activeMode,
        })),
      setTypography: (patch) =>
        set((s) => ({ typography: { ...s.typography, ...patch } })),
      resetTypography: () => set({ typography: DEFAULT_TYPOGRAPHY }),
      toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
      setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
      toggleInspector: () => set((s) => ({ inspectorOpen: !s.inspectorOpen })),
      setInspectorOpen: (inspectorOpen) => set({ inspectorOpen }),
      setTagFilter: (activeTagFilter) => set({ activeTagFilter }),

      ...createWorkspaceSlice(set, get),
      ...createAttachmentsSlice(set, get),
      ...createNotesSlice(set, get),
      ...createCanvasSlice(set, get),
      ...createCollectionsSlice(set, get),
      ...createSyncSlice(set, get),
    }),
    {
      name: "loreweft-prefs-v2",
      version: 2,
      migrate: (persistedState, version) => {
        if (persistedState && typeof persistedState === "object" && version < 2) {
          return {
            ...(persistedState as Record<string, unknown>),
            autoSyncEnabled: true,
          };
        }
        return persistedState as VaultStore;
      },
      onRehydrateStorage: () => (state) => {
        if (state) {
          atlasBus.setAutoSyncEnabled(Boolean(state.autoSyncEnabled));
        }
      },
      partialize: (s) => ({
        // Keep ONLY tiny global preferences in localStorage (all workspace data lives on disk or IndexedDB)
        activeWorkspaceId: s.activeWorkspaceId,
        lastActiveNoteByWorkspace: s.lastActiveNoteByWorkspace,
        demoDataCleared: s.demoDataCleared,
        theme: s.theme,
        typography: s.typography,
        newNoteMode: s.newNoteMode,
        codeLineNumbers: s.codeLineNumbers,
        diskVaultPath: s.diskVaultPath,
        autoSyncEnabled: s.autoSyncEnabled,
      }),
    }
  )
);
