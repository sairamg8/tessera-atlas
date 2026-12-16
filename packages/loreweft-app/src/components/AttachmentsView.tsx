import { useEffect, useMemo, useRef, useState } from "react";
import { atlasBus } from "@atlas/shared";
import { Search, Sparkles, Upload } from "lucide-react";
import { registerLoreweftBackHandler } from "../lib/backStack";
import { formatFileSize, getAttachmentKind } from "../lib/assetResolver";
import { isAndroidTauriRuntime, isDesktopRuntime } from "../lib/nativeVault";
import { useLoreweftPaneActive } from "../lib/paneActiveContext";
import { selectLiveNotes, useVaultStore } from "../store/useVaultStore";
import type { VaultAttachment } from "../types/vault";
import { AttachmentCardGrid } from "./attachments/AttachmentCardGrid";
import { AttachmentModals } from "./attachments/AttachmentModals";
import {
  collectActionFiles,
  type ActionFileEntry,
  type FilterKind,
  type SourceFilter,
} from "./attachments/actionAttachmentHelpers";
import { findFreeCanvasSpot } from "./canvas/canvasGeometry";

export function AttachmentsView() {
  const isPaneActive = useLoreweftPaneActive();
  const {
    workspaces,
    activeWorkspaceId,
    notes,
    activeNoteId,
    canvasBoards,
    activeCanvasBoardId,
    attachments,
    uploadAttachmentFile,
    importDesktopAttachments,
    deleteAttachment,
    togglePinAttachment,
    openAttachmentExternal,
    updateNote,
    addCanvasNode,
    setActiveNote,
    setMode,
  } = useVaultStore();

  const [filter, setFilterState] = useState<FilterKind>(() => {
    try {
      const saved = localStorage.getItem("loreweft_attachments_filter_v1");
      if (saved === "all" || saved === "image" || saved === "pdf" || saved === "media" || saved === "file" || saved === "orphans") {
        return saved;
      }
    } catch { /* ignore */ }
    return "all";
  });
  const setFilter = (next: FilterKind) => {
    setFilterState(next);
    try {
      localStorage.setItem("loreweft_attachments_filter_v1", next);
    } catch { /* ignore */ }
  };
  const [sourceFilter, setSourceFilterState] = useState<SourceFilter>(() => {
    try {
      const saved = localStorage.getItem("loreweft_attachments_source_filter_v1");
      if (saved === "all" || saved === "knowledge" || saved === "action") {
        return saved;
      }
    } catch { /* ignore */ }
    return "all";
  });
  const setSourceFilter = (next: SourceFilter) => {
    setSourceFilterState(next);
    try {
      localStorage.setItem("loreweft_attachments_source_filter_v1", next);
    } catch { /* ignore */ }
  };
  const [query, setQuery] = useState("");
  const [draggingOver, setDraggingOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<VaultAttachment | null>(null);
  const [confirmCleanOrphans, setConfirmCleanOrphans] = useState(false);
  const [previewActionEntry, setPreviewActionEntry] = useState<ActionFileEntry | null>(null);
  const [actionFiles, setActionFiles] = useState<ActionFileEntry[]>(() => collectActionFiles());
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const syncActionFiles = () => setActionFiles(collectActionFiles());
    syncActionFiles();
    return atlasBus.on("tessera-state-updated", syncActionFiles);
  }, []);

  const activeWs = workspaces.find((w) => w.id === activeWorkspaceId);
  const isLocalDisk = activeWs?.storageKind === "local-folder";
  const liveNotes = useMemo(() => selectLiveNotes(notes), [notes]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((prev) => (prev === msg ? null : prev)), 3000);
  };

  useEffect(() => {
    if (!confirmDelete && !confirmCleanOrphans && !previewActionEntry) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setConfirmDelete(null);
        setConfirmCleanOrphans(false);
        setPreviewActionEntry(null);
      }
    };
    if (isPaneActive) {
      window.addEventListener("keydown", onKey);
    }
    const offBack = registerLoreweftBackHandler(() => {
      if (previewActionEntry) {
        setPreviewActionEntry(null);
        return true;
      }
      if (confirmDelete) {
        setConfirmDelete(null);
        return true;
      }
      if (confirmCleanOrphans) {
        setConfirmCleanOrphans(false);
        return true;
      }
      return false;
    }, 30);
    return () => {
      if (isPaneActive) {
        window.removeEventListener("keydown", onKey);
      }
      offBack();
    };
  }, [isPaneActive, confirmDelete, confirmCleanOrphans, previewActionEntry]);

  // Compute usage backlinks across all notes (including Trash so trashed-note media isn't treated as orphan) + all canvas boards
  const usageMap = useMemo(() => {
    const map = new Map<string, { noteRefs: Array<{ id: string; title: string; trashed: boolean }>; canvasCount: number }>();
    const normalizeRel = (p: string) => p.replace(/^(?:\.\/|\/)+/, "");
    const escapeReg = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    for (const att of attachments) {
      const normRel = normalizeRel(att.relPath);
      const encodedRel = normRel.split("/").map((seg) => encodeURIComponent(seg)).join("/");
      const encodedFile = encodeURIComponent(att.fileName);
      const exactFileRe = new RegExp(`(^|[^A-Za-z0-9_.-])${escapeReg(att.fileName)}($|[^A-Za-z0-9_.-])`);

      const matchesBody = (body: string): boolean => {
        if (!body) return false;
        if (body.includes(normRel) || body.includes(encodedRel) || body.includes(encodedFile)) {
          return true;
        }
        return exactFileRe.test(body);
      };

      const noteRefs = notes
        .filter((n) => matchesBody(n.body))
        .map((n) => ({ id: n.id, title: n.title || "Untitled", trashed: Boolean(n.trashedAt) }));

      let canvasCount = 0;
      for (const board of canvasBoards) {
        for (const node of board.nodes) {
          const nodeRel = node.attachmentPath ? normalizeRel(node.attachmentPath) : "";
          if (nodeRel === normRel || (node.text && matchesBody(node.text))) {
            canvasCount++;
          }
        }
      }
      map.set(att.relPath, { noteRefs, canvasCount });
    }
    return map;
  }, [attachments, notes, canvasBoards]);

  const orphanList = useMemo(
    () =>
      attachments.filter((a) => {
        if (a.pinned) return false;
        const u = usageMap.get(a.relPath);
        return !u || (u.noteRefs.length === 0 && u.canvasCount === 0);
      }),
    [attachments, usageMap]
  );

  const totalBytes = useMemo(
    () =>
      attachments.reduce((sum, a) => sum + a.sizeBytes, 0) +
      actionFiles.reduce((sum, f) => sum + (f.attachment.size || 0), 0),
    [attachments, actionFiles]
  );

  const filteredKnowledge = useMemo(() => {
    if (sourceFilter === "action") return [];
    const q = query.trim().toLowerCase();
    return attachments
      .filter((a) => {
        if (q && !a.fileName.toLowerCase().includes(q) && !a.relPath.toLowerCase().includes(q)) {
          return false;
        }
        const kind = getAttachmentKind(a.mimeType, a.relPath);
        if (filter === "image") return kind === "image";
        if (filter === "pdf") return kind === "pdf";
        if (filter === "media") return kind === "audio" || kind === "video";
        if (filter === "file") return kind === "file";
        if (filter === "orphans") {
          const u = usageMap.get(a.relPath);
          return !u || (u.noteRefs.length === 0 && u.canvasCount === 0);
        }
        return true;
      })
      .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  }, [attachments, filter, sourceFilter, query, usageMap]);

  const filteredAction = useMemo(() => {
    if (sourceFilter === "knowledge" || filter === "orphans") return [];
    const q = query.trim().toLowerCase();
    return actionFiles.filter((entry) => {
      const att = entry.attachment;
      if (
        q &&
        !att.name.toLowerCase().includes(q) &&
        !entry.itemKey.toLowerCase().includes(q) &&
        !entry.itemTitle.toLowerCase().includes(q)
      ) {
        return false;
      }
      const kind = getAttachmentKind(att.type, att.name);
      if (filter === "image") return kind === "image";
      if (filter === "pdf") return kind === "pdf";
      if (filter === "media") return kind === "audio" || kind === "video";
      if (filter === "file") return kind === "file";
      return true;
    });
  }, [actionFiles, filter, sourceFilter, query]);

  const jumpToActionTask = (itemId: string) => {
    atlasBus.emit("switch-mode", { mode: "action" });
    window.setTimeout(() => {
      atlasBus.emit("focus-tessera-item", { itemIdOrKey: itemId });
    }, 30);
  };

  const handleUploadFiles = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (list.length === 0) return;
    setUploading(true);
    let succeeded = 0;
    let failed = 0;
    let firstErr = "";
    try {
      for (const f of list) {
        try {
          await uploadAttachmentFile(f);
          succeeded++;
        } catch (err) {
          failed++;
          if (!firstErr && err instanceof Error) firstErr = err.message;
        }
      }
      if (failed === 0) {
        showToast(`Uploaded ${succeeded} file${succeeded > 1 ? "s" : ""} to ${activeWs?.attachmentsDir ?? "Assets"}/`);
      } else if (succeeded > 0) {
        showToast(`Uploaded ${succeeded} file(s); ${failed} failed${firstErr ? ` (${firstErr})` : ""}`);
      } else {
        showToast(firstErr || "Upload failed");
      }
    } finally {
      setUploading(false);
    }
  };

  const handlePickerClick = async () => {
    if (isDesktopRuntime() && !isAndroidTauriRuntime() && isLocalDisk) {
      setUploading(true);
      try {
        const imported = await importDesktopAttachments("all");
        if (imported.length > 0) {
          showToast(`Imported ${imported.length} file${imported.length > 1 ? "s" : ""} into workspace`);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Failed to import files");
      } finally {
        setUploading(false);
      }
      return;
    }
    fileInputRef.current?.click();
  };

  const insertIntoActiveNote = (att: VaultAttachment) => {
    const target = liveNotes.find((n) => n.id === activeNoteId) ?? liveNotes[0];
    if (!target) {
      showToast("Create a note first before inserting an attachment.");
      return;
    }
    const kind = getAttachmentKind(att.mimeType, att.relPath);
    const md = kind === "image" ? `![${att.fileName}](${att.relPath})` : `[${att.fileName}](${att.relPath})`;
    const nextBody = target.body.trimEnd() ? `${target.body.trimEnd()}\n\n${md}` : md;
    updateNote(target.id, { body: nextBody });
    setActiveNote(target.id, true);
    showToast(`Inserted "${att.fileName}" into ${target.title}`);
  };

  const addToActiveCanvas = (att: VaultAttachment) => {
    const kind = getAttachmentKind(att.mimeType, att.relPath);
    const w = kind === "image" ? 340 : 280;
    const h = kind === "image" ? 240 : 120;
    const boardNodes =
      canvasBoards.find((b) => b.id === activeCanvasBoardId)?.nodes ??
      canvasBoards[0]?.nodes ??
      [];
    const spot = findFreeCanvasSpot(boardNodes, w, h, { x: 260, y: 200 });
    addCanvasNode({
      type: kind === "image" ? "image" : "file",
      title: att.fileName,
      fileName: att.fileName,
      attachmentPath: att.relPath,
      mimeType: att.mimeType,
      sizeBytes: att.sizeBytes,
      x: spot.x,
      y: spot.y,
      w,
      h,
    });
    setMode("canvas");
  };

  const executeCleanOrphans = async () => {
    const snapshot = [...orphanList];
    setConfirmCleanOrphans(false);
    if (snapshot.length === 0) return;
    let removed = 0;
    let failed = 0;
    for (const o of snapshot) {
      try {
        await deleteAttachment(o.relPath);
        removed++;
      } catch {
        failed++;
      }
    }
    showToast(
      failed === 0
        ? `Cleaned up ${removed} orphaned attachment(s).`
        : `Cleaned ${removed} orphan(s); ${failed} failed.`
    );
  };

  const executeDeleteSingle = async () => {
    const target = confirmDelete;
    setConfirmDelete(null);
    if (!target) return;
    try {
      await deleteAttachment(target.relPath);
      showToast(`Deleted "${target.fileName}".`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : `Failed to delete "${target.fileName}"`);
    }
  };

  return (
    <div
      className="attachments-shell"
      onDragOver={(e) => {
        e.preventDefault();
        setDraggingOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDraggingOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDraggingOver(false);
        if (e.dataTransfer.files?.length) {
          void handleUploadFiles(e.dataTransfer.files);
        }
      }}
    >
      {/* Header */}
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: "var(--text-headline)", fontFamily: "var(--font-display)", fontWeight: 650, letterSpacing: "-0.015em" }}>
            Files
          </h2>
          <div style={{ fontSize: "var(--fs-secondary)", color: "var(--text-muted)", marginTop: 3 }}>
            {activeWs?.name}: {attachments.length} Knowledge · {actionFiles.length} Action ·{" "}
            {formatFileSize(totalBytes)} total
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {orphanList.length > 0 && (
            <button
              className="icon-btn bordered"
              onClick={() => setConfirmCleanOrphans(true)}
              style={{ fontSize: "var(--text-meta)", color: "var(--status-warn)" }}
              title="Remove files not referenced in any note or canvas"
            >
              <Sparkles size={13} /> Clean {orphanList.length} Orphan{orphanList.length > 1 ? "s" : ""}
            </button>
          )}
          <button
            className="icon-btn bordered active"
            onClick={() => void handlePickerClick()}
            disabled={uploading}
            style={{ fontSize: "var(--fs-secondary)", fontWeight: 600, padding: "0 14px", height: 34 }}
          >
            <Upload size={14} /> {uploading ? "Uploading..." : "Upload Files"}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            style={{ display: "none" }}
            onChange={(e) => {
              if (e.target.files?.length) {
                void handleUploadFiles(e.target.files);
                e.target.value = "";
              }
            }}
          />
        </div>
      </div>

      {/* Dropzone banner */}
      <div
        onClick={() => void handlePickerClick()}
        style={{
          padding: "16px 20px",
          borderRadius: 12,
          border: `1.5px dashed ${draggingOver ? "var(--accent)" : "var(--border-strong)"}`,
          background: draggingOver ? "var(--accent-soft)" : "var(--bg-surface)",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          cursor: "pointer",
          transition: "border-color var(--ease-fast-effects), background-color var(--ease-fast-effects)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <Upload size={18} style={{ color: "var(--accent)" }} />
          <div>
            <div style={{ fontSize: "var(--fs-secondary)", fontWeight: 550 }}>
              {draggingOver ? "Release to upload into workspace" : "Drop images, PDFs, audio, videos, or documents here"}
            </div>
            <div style={{ fontSize: "var(--text-meta)", color: "var(--text-muted)" }}>
              SHA-256 deduplicated · Stored locally in your workspace · Portable Markdown links
            </div>
          </div>
        </div>
        <span style={{ fontSize: "var(--text-meta)", color: "var(--accent)", fontWeight: 500 }}>Browse…</span>
      </div>

      {/* Source & Type Filter + Search Bar */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
          {(
            [
              ["all", `All (${attachments.length + actionFiles.length})`],
              ["knowledge", `Knowledge (${attachments.length})`],
              ["action", `Action (${actionFiles.length})`],
            ] as Array<[SourceFilter, string]>
          ).map(([id, label]) => (
            <button
              key={`src-${id}`}
              onClick={() => setSourceFilter(id)}
              className={`icon-btn bordered ${sourceFilter === id ? "active" : ""}`}
              style={{ fontSize: "var(--text-meta)", height: 30, padding: "0 10px" }}
            >
              {label}
            </button>
          ))}
          <span style={{ width: 1, height: 18, background: "var(--border-subtle)", margin: "0 2px" }} aria-hidden="true" />
          {(
            [
              ["all", "All Types"],
              ["image", "Images"],
              ["pdf", "PDFs"],
              ["media", "Audio / Video"],
              ["file", "Documents"],
              ["orphans", `Orphans (${orphanList.length})`],
            ] as Array<[FilterKind, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setFilter(id)}
              className={`icon-btn bordered ${filter === id ? "active" : ""}`}
              style={{ fontSize: "var(--text-meta)", height: 30, padding: "0 10px" }}
            >
              {label}
            </button>
          ))}
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            padding: "5px 10px",
            borderRadius: 8,
            border: "1px solid var(--border-subtle)",
            background: "var(--bg-surface)",
            minWidth: 220,
          }}
        >
          <Search size={13} style={{ color: "var(--text-muted)" }} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter attachments..."
            style={{ border: "none", background: "transparent", outline: "none", fontSize: "var(--fs-secondary)", flex: 1 }}
          />
        </div>
      </div>

      {toast && (
        <div
          style={{
            padding: "8px 14px",
            borderRadius: 9,
            background: "var(--accent-soft)",
            border: "1px solid var(--accent)",
            color: "var(--text-primary)",
            fontSize: "var(--fs-secondary)",
          }}
        >
          {toast}
        </div>
      )}

      <AttachmentCardGrid
        filteredKnowledge={filteredKnowledge}
        filteredAction={filteredAction}
        totalCount={attachments.length + actionFiles.length}
        activeWorkspaceId={activeWorkspaceId}
        isLocalDisk={isLocalDisk}
        usageMap={usageMap}
        onSelectNote={(noteId) => setActiveNote(noteId, true)}
        onInsertIntoActiveNote={insertIntoActiveNote}
        onAddToActiveCanvas={addToActiveCanvas}
        onTogglePinAttachment={togglePinAttachment}
        onOpenAttachmentExternal={openAttachmentExternal}
        onRequestDelete={setConfirmDelete}
        onPreviewActionEntry={setPreviewActionEntry}
        onJumpToActionTask={jumpToActionTask}
        onShowToast={showToast}
      />

      <AttachmentModals
        previewActionEntry={previewActionEntry}
        confirmDelete={confirmDelete}
        confirmCleanOrphans={confirmCleanOrphans}
        orphanCount={orphanList.length}
        workspaceName={activeWs?.name}
        usageMap={usageMap}
        onClosePreview={() => setPreviewActionEntry(null)}
        onJumpToActionTask={jumpToActionTask}
        onCancelConfirm={() => {
          setConfirmDelete(null);
          setConfirmCleanOrphans(false);
        }}
        onExecuteDeleteSingle={executeDeleteSingle}
        onExecuteCleanOrphans={executeCleanOrphans}
      />
    </div>
  );
}
