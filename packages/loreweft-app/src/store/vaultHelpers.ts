import type {
  CanvasBoard,
  CanvasEdge,
  CanvasNode,
  SavedCollection,
  VaultAttachment,
  VaultNote,
  WorkspaceSnapshotData,
} from "../types/vault";
import {
  DEMO_NOTE_IDS,
  DEMO_NOTE_KEYS,
  MAX_FOLDER_DEPTH,
  makeDefaultBoard,
  makeDefaultCollections,
} from "./vaultConstants";
import type { VaultStore } from "./vaultTypes";

export function uid(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `${prefix}${Date.now().toString(36).toUpperCase()}${rand}`;
}

export function selectLiveNotes(notes: VaultNote[]): VaultNote[] {
  return notes.filter((n) => !n.trashedAt);
}

export function normalizeFolderPath(raw: string): string {
  return raw
    .split(/[\\/]+/)
    .map((seg) =>
      seg
        .replace(/[<>:"|?*]/g, "-")
        .trim()
        .replace(/^\.+|\.+$/g, "")
    )
    .filter((seg) => seg.length > 0 && seg !== "." && seg !== "..")
    .slice(0, MAX_FOLDER_DEPTH)
    .join("/");
}

export function expandFolderAncestors(folderList: string[]): string[] {
  const set = new Set<string>();
  for (const raw of folderList) {
    const clean = normalizeFolderPath(raw);
    if (!clean) continue;
    const parts = clean.split("/");
    let acc = "";
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      set.add(acc);
    }
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

export function isDemoNoteItem(note: VaultNote): boolean {
  return DEMO_NOTE_IDS.has(note.id) || DEMO_NOTE_KEYS.has(`${note.folder}::${note.title}`);
}

export function makeBlankNote(title = "Quick Note", folder = "Inbox"): VaultNote {
  const ts = Date.now();
  return {
    id: uid("01LW"),
    folder,
    title,
    status: "backlog",
    tags: [],
    createdAt: ts,
    updatedAt: ts,
    body: "",
  };
}

/**
 * Collapses duplicate empty boards that share the same normalized name (e.g. two empty
 * "Main Canvas" boards created with random IDs across devices). Non-empty boards are
 * always preserved; for duplicate empty boards, `board_main` or the newest is kept.
 */
export function dedupeCanvasBoards(boards: CanvasBoard[]): CanvasBoard[] {
  if (boards.length <= 1) return boards;
  const byId = new Map<string, CanvasBoard>();
  for (const b of boards) {
    const existing = byId.get(b.id);
    if (!existing || (b.updatedAt ?? 0) >= (existing.updatedAt ?? 0)) {
      byId.set(b.id, b);
    }
  }

  const dedupedById = Array.from(byId.values());
  const emptyByName = new Map<string, CanvasBoard>();
  const nonEmpty: CanvasBoard[] = [];
  const hasNonEmptyWithName = new Set<string>();

  for (const b of dedupedById) {
    const hasContent = (b.nodes?.length ?? 0) > 0 || (b.edges?.length ?? 0) > 0;
    const normName = (b.name || "Main Canvas").trim().toLowerCase();
    if (hasContent) {
      hasNonEmptyWithName.add(normName);
      nonEmpty.push(b);
    }
  }

  for (const b of dedupedById) {
    const hasContent = (b.nodes?.length ?? 0) > 0 || (b.edges?.length ?? 0) > 0;
    if (hasContent) continue;
    const normName = (b.name || "Main Canvas").trim().toLowerCase();
    // If a non-empty board with the exact default name "main canvas" exists, drop redundant empty "Main Canvas"
    if (normName === "main canvas" && hasNonEmptyWithName.has(normName)) {
      continue;
    }
    const prev = emptyByName.get(normName);
    if (!prev) {
      emptyByName.set(normName, b);
    } else if (b.id === "board_main" && prev.id !== "board_main") {
      emptyByName.set(normName, b);
    } else if (prev.id !== "board_main" && (b.updatedAt ?? 0) > (prev.updatedAt ?? 0)) {
      emptyByName.set(normName, b);
    }
  }

  const result = [...nonEmpty, ...Array.from(emptyByName.values())];
  if (result.length === 0) return [makeDefaultBoard("board_main")];
  // Preserve deterministic board_main first if present
  return result.sort((a, b) => {
    if (a.id === "board_main" && b.id !== "board_main") return -1;
    if (b.id === "board_main" && a.id !== "board_main") return 1;
    return 0;
  });
}

export function mergeCanvasBoardsSafely(
  localBoards: CanvasBoard[],
  remoteBoards?: CanvasBoard[]
): CanvasBoard[] {
  if (!remoteBoards || remoteBoards.length === 0) return dedupeCanvasBoards(localBoards);
  const byId = new Map<string, CanvasBoard>();
  for (const lb of localBoards) {
    byId.set(lb.id, lb);
  }
  for (const rb of remoteBoards) {
    const lb = byId.get(rb.id);
    if (!lb || (rb.updatedAt ?? 0) >= (lb.updatedAt ?? 0)) {
      byId.set(rb.id, rb);
    }
  }
  return dedupeCanvasBoards(Array.from(byId.values()));
}

export function mergeCollectionsSafely(
  localCols: SavedCollection[],
  remoteCols?: SavedCollection[]
): SavedCollection[] {
  if (!remoteCols || remoteCols.length === 0) return localCols;
  const byId = new Map<string, SavedCollection>();
  for (const lc of localCols) byId.set(lc.id, lc);
  for (const rc of remoteCols) byId.set(rc.id, rc);
  return Array.from(byId.values());
}

export function mergeAttachmentPins(
  localAttachments: VaultAttachment[],
  remoteAttachments?: VaultAttachment[]
): VaultAttachment[] {
  if (!remoteAttachments || remoteAttachments.length === 0) return localAttachments;
  const remotePinByPath = new Map<string, boolean>();
  for (const r of remoteAttachments) {
    if (r.pinned) remotePinByPath.set(r.relPath, true);
  }
  return localAttachments.map((att) =>
    att.pinned || !remotePinByPath.get(att.relPath) ? att : { ...att, pinned: true }
  );
}

export function parseBoardsFromDisk(
  boardsJson: string | null,
  legacyCanvasJson: string | null
): CanvasBoard[] {
  if (boardsJson) {
    try {
      const parsed = JSON.parse(boardsJson) as CanvasBoard[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        return dedupeCanvasBoards(parsed);
      }
    } catch {
      // Fallback
    }
  }
  if (legacyCanvasJson) {
    try {
      const legacy = JSON.parse(legacyCanvasJson) as { nodes?: CanvasNode[]; edges?: CanvasEdge[] };
      if (Array.isArray(legacy.nodes) || Array.isArray(legacy.edges)) {
        return [
          {
            id: "board_main",
            name: "Main Canvas",
            nodes: legacy.nodes ?? [],
            edges: legacy.edges ?? [],
            updatedAt: Date.now(),
          },
        ];
      }
    } catch {
      // Fallback
    }
  }
  return [makeDefaultBoard("board_main")];
}

export function parseCollectionsFromDisk(collectionsJson: string | null): SavedCollection[] {
  if (collectionsJson) {
    try {
      const parsed = JSON.parse(collectionsJson) as SavedCollection[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch {
      // Fallback
    }
  }
  return makeDefaultCollections();
}

export function buildSnapshotFromState(s: VaultStore): WorkspaceSnapshotData {
  return {
    workspaceId: s.activeWorkspaceId,
    notes: s.notes,
    folders: s.folders,
    checkpoints: s.checkpoints,
    activeNoteId: s.activeNoteId,
    canvasBoards: s.canvasBoards,
    activeCanvasBoardId: s.activeCanvasBoardId,
    savedCollections: s.savedCollections,
    attachments: s.attachments,
    lastSyncedAt: s.sync.lastSyncedAt,
    deletedNotes: s.deletedNotes,
    updatedAt: Date.now(),
  };
}
