import { useEffect, useMemo, type Dispatch, type SetStateAction } from "react";
import { getDailyTaskSummary } from "../../lib/dailyTasks";
import type { VaultAttachment, VaultNote } from "../../types/vault";
import { buildFolderTree } from "./folderTree";

interface Args {
  notes: VaultNote[];
  attachments: VaultAttachment[];
  folders: string[];
  activeTagFilter: string | null;
  activeNoteId: string | null;
  activeWorkspaceId: string;
  todayKey: string;
  setExpandedFolders: Dispatch<SetStateAction<Record<string, boolean>>>;
}

/** Derived note lists (live/trashed/pinned/favorites/tags/tree) plus auto-expanding the active note's folder chain. */
export function useSidebarDerived({
  notes,
  attachments,
  folders,
  activeTagFilter,
  activeNoteId,
  activeWorkspaceId,
  todayKey,
  setExpandedFolders
}: Args) {
  const liveNotes = useMemo(() => notes.filter((n) => !n.trashedAt), [notes]);
  const trashedNotes = useMemo(() => notes.filter((n) => Boolean(n.trashedAt)), [notes]);
  const pinnedNotes = useMemo(() => liveNotes.filter((n) => Boolean(n.pinned)), [liveNotes]);
  const pinnedAttachments = useMemo(
    () => attachments.filter((a) => Boolean(a.pinned)),
    [attachments]
  );
  const favoriteNotes = useMemo(() => liveNotes.filter((n) => n.favorite), [liveNotes]);

  const filteredNotes = useMemo(
    () => (activeTagFilter ? liveNotes.filter((n) => n.tags.includes(activeTagFilter)) : liveNotes),
    [liveNotes, activeTagFilter]
  );

  const folderTree = useMemo(
    () => buildFolderTree(activeTagFilter ? [] : folders, filteredNotes),
    [folders, filteredNotes, activeTagFilter]
  );

  const allTags = useMemo(
    () => Array.from(new Set(liveNotes.flatMap((n) => n.tags))).sort(),
    [liveNotes]
  );

  const dailySummary = useMemo(() => getDailyTaskSummary(notes, todayKey), [notes, todayKey]);

  useEffect(() => {
    const active = liveNotes.find((n) => n.id === activeNoteId);
    if (!active?.folder) return;
    const parts = active.folder.split("/").filter(Boolean);
    setExpandedFolders((prev) => {
      const next = { ...prev };
      let acc = "";
      let changed = false;
      for (const p of parts) {
        acc = acc ? `${acc}/${p}` : p;
        if (!next[acc]) {
          next[acc] = true;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [activeNoteId, activeWorkspaceId, liveNotes]);

  return { liveNotes, trashedNotes, pinnedNotes, pinnedAttachments, favoriteNotes, filteredNotes, folderTree, allTags, dailySummary };
}
