import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Copy,
  Eye,
  ExternalLink,
  FileAudio,
  FileImage,
  FileText,
  FileVideo,
  LayoutGrid,
  Paperclip,
  Pin,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
  Zap,
} from "lucide-react";
import {
  formatFileSize,
  getAttachmentKind,
  resolveAssetUrl,
  resolveAssetUrlSync,
} from "../lib/assetResolver";
import { formatRelativeTime } from "../lib/markdown";
import { copyTextWithNativeFallback, isAndroidTauriRuntime, isDesktopRuntime } from "../lib/nativeVault";
import { useLoreweftPaneActive } from "../lib/paneActiveContext";
import { getLoreweftPortalTarget } from "../lib/portalHost";
import { selectLiveNotes, useVaultStore } from "../store/useVaultStore";
import type { VaultAttachment } from "../types/vault";
import { findFreeCanvasSpot } from "./canvas/canvasGeometry";

type FilterKind = "all" | "image" | "pdf" | "media" | "file" | "orphans";
type SourceFilter = "all" | "knowledge" | "action";

interface ActionAttachmentDto {
  id: string;
  name: string;
  size: number;
  type: string;
  dataUrl?: string | null;
  localPath?: string | null;
  source?: "file" | "photo" | "video";
  thumbnailDataUrl?: string | null;
}

interface ActionFileEntry {
  id: string;
  itemId: string;
  itemKey: string;
  itemTitle: string;
  updatedAt: number;
  attachment: ActionAttachmentDto;
}

function resolveActionMediaSrc(localPath?: string | null): string | null {
  if (!localPath || typeof localPath !== "string") return null;
  const trimmed = localPath.trim();
  if (!trimmed) return null;
  if (typeof window !== "undefined") {
    const cap = (window as unknown as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        convertFileSrc?: (path: string) => string;
      };
    }).Capacitor;
    if (cap?.isNativePlatform?.()) {
      if (typeof cap.convertFileSrc === "function") return cap.convertFileSrc(trimmed);
      const normalized = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
      return `https://localhost/_capacitor_file_${encodeURI(normalized)}`;
    }
  }
  return null;
}

function collectActionFiles(): ActionFileEntry[] {
  if (typeof window === "undefined") return [];
  const w = window as unknown as {
    __atlasTesseraState?: {
      snapshot?: {
        items?: Array<{
          id: string;
          key: string;
          title: string;
          updatedAt: number;
          deletedAt?: number | null;
          attachments?: ActionAttachmentDto[];
        }>;
      };
    };
  };
  let items = w.__atlasTesseraState?.snapshot?.items;
  if (!items) {
    try {
      const raw = localStorage.getItem("tessera_flow_snapshot_v1");
      if (raw) {
        const parsed = JSON.parse(raw) as { items?: typeof items };
        if (Array.isArray(parsed?.items)) items = parsed.items;
      }
    } catch {
      // Ignore storage parse error
    }
  }
  if (!Array.isArray(items)) return [];
  const out: ActionFileEntry[] = [];
  for (const it of items) {
    if (it.deletedAt || !Array.isArray(it.attachments)) continue;
    for (const att of it.attachments) {
      out.push({
        id: `${it.id}:${att.id}`,
        itemId: it.id,
        itemKey: it.key,
        itemTitle: it.title || "Untitled Task",
        updatedAt: it.updatedAt || 0,
        attachment: att,
      });
    }
  }
  return out;
}

function AttachmentThumbnail({
  att,
  workspaceId,
  isLocalDisk,
}: {
  att: VaultAttachment;
  workspaceId: string;
  isLocalDisk: boolean;
}) {
  const kind = getAttachmentKind(att.mimeType, att.relPath);
  const [url, setUrl] = useState<string | null>(() =>
    kind === "image" ? resolveAssetUrlSync(att.relPath, workspaceId, isLocalDisk) : null
  );
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
    if (kind !== "image") {
      setUrl(null);
      return;
    }
    const sync = resolveAssetUrlSync(att.relPath, workspaceId, isLocalDisk);
    if (sync) {
      setUrl(sync);
      return;
    }
    let alive = true;
    void resolveAssetUrl(att.relPath, workspaceId, isLocalDisk).then((u) => {
      if (alive) setUrl(u);
    });
    return () => {
      alive = false;
    };
  }, [att.relPath, kind, workspaceId, isLocalDisk]);

  if (kind === "image" && url && !imgError) {
    return (
      <img
        src={url}
        alt={att.fileName}
        onError={() => setImgError(true)}
        style={{ width: "100%", height: 132, objectFit: "cover", display: "block" }}
      />
    );
  }

  const Icon =
    kind === "image"
      ? FileImage
      : kind === "pdf"
      ? FileText
      : kind === "audio"
      ? FileAudio
      : kind === "video"
      ? FileVideo
      : Paperclip;

  return (
    <div
      style={{
        width: "100%",
        height: 132,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        background: "var(--bg-sidebar)",
        color: "var(--accent)",
      }}
    >
      <Icon size={28} />
      <span style={{ fontSize: "var(--text-micro)", fontFamily: "var(--font-mono)", color: "var(--text-muted)", textTransform: "uppercase" }}>
        {att.fileName.split(".").pop() || kind}
      </span>
    </div>
  );
}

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

  const [filter, setFilter] = useState<FilterKind>("all");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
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
    window.addEventListener("atlas:tessera-state-updated", syncActionFiles);
    return () => window.removeEventListener("atlas:tessera-state-updated", syncActionFiles);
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
    const onBack = (e: Event) => {
      e.preventDefault();
      setConfirmDelete(null);
      setConfirmCleanOrphans(false);
      setPreviewActionEntry(null);
    };
    if (isPaneActive) {
      window.addEventListener("keydown", onKey);
    }
    window.addEventListener("loreweft:back", onBack);
    return () => {
      if (isPaneActive) {
        window.removeEventListener("keydown", onKey);
      }
      window.removeEventListener("loreweft:back", onBack);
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
    return attachments.filter((a) => {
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
    }).sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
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
    window.dispatchEvent(new CustomEvent("atlas:switch-mode", { detail: { mode: "action" } }));
    window.setTimeout(() => {
      window.dispatchEvent(new CustomEvent("atlas:focus-tessera-item", { detail: { itemIdOrKey: itemId } }));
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
          <h2 style={{ margin: 0, fontSize: "var(--text-headline)", fontWeight: 700, letterSpacing: "-0.02em" }}>
            Global Files &amp; Attachments
          </h2>
          <div style={{ fontSize: "var(--text-secondary)", color: "var(--text-muted)", marginTop: 3 }}>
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
            style={{ fontSize: "var(--text-secondary)", fontWeight: 600, padding: "0 14px", height: 34 }}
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
            <div style={{ fontSize: "var(--text-secondary)", fontWeight: 550 }}>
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
            style={{ border: "none", background: "transparent", outline: "none", fontSize: "var(--text-secondary)", flex: 1 }}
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
            fontSize: "var(--text-secondary)",
          }}
        >
          {toast}
        </div>
      )}

      {/* Attachments Grid */}
      {filteredKnowledge.length === 0 && filteredAction.length === 0 ? (
        <div
          style={{
            padding: 40,
            textAlign: "center",
            color: "var(--text-muted)",
            fontSize: "var(--text-secondary)",
            borderRadius: 12,
            border: "1px solid var(--border-subtle)",
            background: "var(--bg-surface)",
          }}
        >
          {attachments.length + actionFiles.length === 0
            ? "No files uploaded across Knowledge or Action yet. Drop any file above or attach media to a task."
            : "No attachments match your current filter."}
        </div>
      ) : (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))",
            gap: 14,
          }}
        >
          {filteredKnowledge.map((att) => {
            const usage = usageMap.get(att.relPath);
            const noteRefs = usage?.noteRefs ?? [];
            const canvasCount = usage?.canvasCount ?? 0;
            const isOrphan = noteRefs.length === 0 && canvasCount === 0;
            const kind = getAttachmentKind(att.mimeType, att.relPath);

            return (
              <div
                key={att.relPath}
                style={{
                  borderRadius: 11,
                  border: "1px solid var(--border-subtle)",
                  background: "var(--bg-surface)",
                  overflow: "hidden",
                  display: "flex",
                  flexDirection: "column",
                }}
              >
                <AttachmentThumbnail
                  att={att}
                  workspaceId={activeWorkspaceId}
                  isLocalDisk={isLocalDisk}
                />

                <div style={{ padding: "10px 12px", display: "grid", gap: 6, flex: 1 }}>
                  <div
                    title={att.fileName}
                    style={{
                      fontSize: "var(--text-secondary)",
                      fontWeight: 600,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {att.fileName}
                  </div>
                  <div style={{ fontSize: "var(--text-micro)", color: "var(--text-muted)", display: "flex", justifyContent: "space-between" }}>
                    <span>{formatFileSize(att.sizeBytes)}</span>
                    <span>{att.createdAt ? formatRelativeTime(att.createdAt) : "local"}</span>
                  </div>

                  {/* Usage Backlinks */}
                  <div style={{ fontSize: "var(--text-micro)", color: isOrphan ? "var(--status-warn)" : "var(--text-secondary)" }}>
                    {isOrphan ? (
                      <span>Unused orphan</span>
                    ) : (
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 4, alignItems: "center" }}>
                        {noteRefs.slice(0, 2).map((nr) => (
                          <button
                            key={nr.id}
                            onClick={() => setActiveNote(nr.id, true)}
                            style={{
                              background: "var(--accent-soft)",
                              color: "var(--accent)",
                              border: "none",
                              borderRadius: 5,
                              padding: "1px 6px",
                              fontSize: "var(--text-micro)",
                              cursor: "pointer",
                              maxWidth: 140,
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {nr.title}
                          </button>
                        ))}
                        {noteRefs.length > 2 && <span>+{noteRefs.length - 2} notes</span>}
                        {canvasCount > 0 && <span>· {canvasCount} canvas</span>}
                      </div>
                    )}
                  </div>

                  {/* Action Row */}
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 6,
                      paddingTop: 6,
                      marginTop: "auto",
                      borderTop: "1px solid var(--border-subtle)",
                    }}
                  >
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                      <button
                        className="icon-btn"
                        style={{ padding: "0 8px", fontSize: "var(--text-micro)" }}
                        onClick={() => insertIntoActiveNote(att)}
                        title="Insert into active note"
                      >
                        <Plus size={12} /> Note
                      </button>
                      <button
                        className="icon-btn"
                        style={{ padding: "0 8px", fontSize: "var(--text-micro)" }}
                        onClick={() => addToActiveCanvas(att)}
                        title="Place on active canvas"
                      >
                        <LayoutGrid size={12} />
                      </button>
                      <button
                        className="icon-btn"
                        style={{ padding: "0 8px" }}
                        onClick={() => {
                          const md =
                            kind === "image"
                              ? `![${att.fileName}](${att.relPath})`
                              : `[${att.fileName}](${att.relPath})`;
                          copyTextWithNativeFallback(md);
                          showToast("Copied Markdown link!");
                        }}
                        title="Copy Markdown link"
                      >
                        <Copy size={12} />
                      </button>
                    </div>
                    <div style={{ display: "flex", gap: 4 }}>
                      <button
                        type="button"
                        className="icon-btn"
                        style={{
                          padding: "0 8px",
                          color: att.pinned ? "var(--accent)" : undefined,
                        }}
                        onClick={() => togglePinAttachment(att.relPath)}
                        title={att.pinned ? "Unpin file from vault" : "Pin file to vault"}
                        aria-label={att.pinned ? `Unpin ${att.fileName}` : `Pin ${att.fileName}`}
                      >
                        <Pin size={12} />
                      </button>
                      <button
                        className="icon-btn"
                        style={{ padding: "0 8px" }}
                        onClick={() =>
                          void openAttachmentExternal(att.relPath).catch((err) =>
                            showToast(err instanceof Error ? err.message : "Failed to open file")
                          )
                        }
                        title="Open file"
                      >
                        <ExternalLink size={12} />
                      </button>
                      <button
                        className="icon-btn"
                        style={{ padding: "0 8px", color: "var(--status-warn)" }}
                        onClick={() => setConfirmDelete(att)}
                        title="Delete file"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}

          {filteredAction.map((entry) => {
            const att = entry.attachment;
            const kind = getAttachmentKind(att.type, att.name);
            const thumbSrc =
              att.thumbnailDataUrl ||
              (kind === "image" ? (att.dataUrl || resolveActionMediaSrc(att.localPath)) : null);
            const Icon =
              kind === "image"
                ? FileImage
                : kind === "pdf"
                ? FileText
                : kind === "audio"
                ? FileAudio
                : kind === "video"
                ? FileVideo
                : Paperclip;

            return (
              <div
                key={entry.id}
                style={{
                  borderRadius: 11,
                  border: "1px solid var(--border-subtle)",
                  background: "var(--bg-surface)",
                  overflow: "hidden",
                  display: "flex",
                  flexDirection: "column",
                }}
              >
                {thumbSrc ? (
                  <img
                    src={thumbSrc}
                    alt={att.name}
                    style={{ width: "100%", height: 132, objectFit: "cover", display: "block" }}
                  />
                ) : (
                  <div
                    style={{
                      width: "100%",
                      height: 132,
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 6,
                      background: "var(--bg-sidebar)",
                      color: "var(--accent)",
                    }}
                  >
                    <Icon size={28} />
                    <span
                      style={{
                        fontSize: "var(--text-micro)",
                        fontFamily: "var(--font-mono)",
                        color: "var(--text-muted)",
                        textTransform: "uppercase",
                      }}
                    >
                      {att.name.split(".").pop() || kind}
                    </span>
                  </div>
                )}

                <div style={{ padding: "10px 12px", display: "grid", gap: 6, flex: 1 }}>
                  <div
                    title={att.name}
                    style={{
                      fontSize: "var(--text-secondary)",
                      fontWeight: 600,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {att.name}
                  </div>
                  <div style={{ fontSize: "var(--text-micro)", color: "var(--text-muted)", display: "flex", justifyContent: "space-between" }}>
                    <span>{formatFileSize(att.size || 0)}</span>
                    <span>{entry.updatedAt ? formatRelativeTime(entry.updatedAt) : "Action"}</span>
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <button
                      type="button"
                      onClick={() => jumpToActionTask(entry.itemId)}
                      title={`Open Action task ${entry.itemKey}: ${entry.itemTitle}`}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                        background: "var(--accent-soft)",
                        color: "var(--accent)",
                        border: "none",
                        borderRadius: 5,
                        padding: "2px 7px",
                        fontSize: "var(--text-micro)",
                        fontWeight: 600,
                        cursor: "pointer",
                        maxWidth: "100%",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      <Zap size={11} style={{ flexShrink: 0 }} />
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                        Action · {entry.itemKey} — {entry.itemTitle}
                      </span>
                    </button>
                  </div>

                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 6,
                      paddingTop: 6,
                      marginTop: "auto",
                      borderTop: "1px solid var(--border-subtle)",
                    }}
                  >
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ padding: "0 8px", fontSize: "var(--text-micro)" }}
                      onClick={() => setPreviewActionEntry(entry)}
                    >
                      <Eye size={12} /> Preview
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ padding: "0 8px", fontSize: "var(--text-micro)" }}
                      onClick={() => jumpToActionTask(entry.itemId)}
                    >
                      <ExternalLink size={12} /> Open Task
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {previewActionEntry &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="lw-modal-backdrop" onClick={() => setPreviewActionEntry(null)}>
            <div
              className="lw-modal-card"
              style={{ maxWidth: 640 }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="lw-sheet-handle" aria-hidden="true" />
              <div className="lw-modal-header">
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 650, fontSize: "var(--text-body)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {previewActionEntry.attachment.name}
                  </div>
                  <div style={{ fontSize: "var(--text-micro)", color: "var(--text-muted)" }}>
                    Action · {previewActionEntry.itemKey} — {previewActionEntry.itemTitle}
                  </div>
                </div>
                <button className="icon-btn" onClick={() => setPreviewActionEntry(null)} aria-label="Close Preview">
                  <X size={20} />
                </button>
              </div>
              {(() => {
                const att = previewActionEntry.attachment;
                const src = att.dataUrl || resolveActionMediaSrc(att.localPath) || att.thumbnailDataUrl;
                const kind = getAttachmentKind(att.type, att.name);
                if (kind === "image" && src) {
                  return <img src={src} alt={att.name} style={{ maxWidth: "100%", maxHeight: "65vh", objectFit: "contain", borderRadius: 10 }} />;
                }
                if (kind === "video" && src) {
                  return <video src={src} controls style={{ maxWidth: "100%", maxHeight: "65vh", borderRadius: 10 }} />;
                }
                if (kind === "audio" && src) {
                  return <audio src={src} controls style={{ width: "100%" }} />;
                }
                if (kind === "pdf" && src) {
                  return <iframe src={src} title={att.name} style={{ width: "100%", height: "60vh", border: "none", borderRadius: 10 }} />;
                }
                return (
                  <div style={{ padding: 20, textAlign: "center", color: "var(--text-secondary)", fontSize: "var(--text-secondary)" }}>
                    Stored on Action task {previewActionEntry.itemKey} ({formatFileSize(att.size || 0)}). Open the task to inspect or download.
                  </div>
                );
              })()}
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <button
                  type="button"
                  className="lw-primary-btn"
                  style={{ padding: "0 14px" }}
                  onClick={() => {
                    const id = previewActionEntry.itemId;
                    setPreviewActionEntry(null);
                    jumpToActionTask(id);
                  }}
                >
                  <Zap size={14} /> Open in Action
                </button>
              </div>
            </div>
          </div>,
          getLoreweftPortalTarget()
        )}

      {(confirmDelete || confirmCleanOrphans) &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="lw-modal-backdrop"
            onClick={() => {
              setConfirmDelete(null);
              setConfirmCleanOrphans(false);
            }}
          >
            <div
              className="lw-modal-card"
              style={{ maxWidth: 420 }}
              onClick={(e) => e.stopPropagation()}
            >
              {confirmDelete ? (
                <>
                  <div className="lw-sheet-handle" aria-hidden="true" />
                  {(() => {
                    const refUsage = usageMap.get(confirmDelete.relPath);
                    const noteCount = refUsage?.noteRefs.length ?? 0;
                    const canvasCount = refUsage?.canvasCount ?? 0;
                    const totalRefs = noteCount + canvasCount;
                    return (
                      <>
                        <div className="lw-modal-title">Delete Attachment?</div>
                        <p className="lw-modal-copy">
                          Delete <strong>{confirmDelete.fileName}</strong> from "{activeWs?.name}"?
                          {totalRefs > 0
                            ? ` It is still referenced in ${noteCount} note(s) and ${canvasCount} canvas card(s).`
                            : " This cannot be undone."}
                        </p>
                      </>
                    );
                  })()}
                  <div className="lw-modal-actions">
                    <button
                      type="button"
                      className="icon-btn bordered"
                      onClick={() => setConfirmDelete(null)}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="icon-btn bordered"
                      style={{ color: "var(--status-warn)", borderColor: "var(--status-warn)" }}
                      onClick={() => void executeDeleteSingle()}
                    >
                      Delete File
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="lw-sheet-handle" aria-hidden="true" />
                  <div className="lw-modal-title">Clean Orphaned Attachments?</div>
                  <p className="lw-modal-copy">
                    Delete {orphanList.length} unreferenced attachment(s) from "{activeWs?.name}"? This cannot be undone.
                  </p>
                  <div className="lw-modal-actions">
                    <button
                      type="button"
                      className="icon-btn bordered"
                      onClick={() => setConfirmCleanOrphans(false)}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="icon-btn bordered"
                      style={{ color: "var(--status-warn)", borderColor: "var(--status-warn)" }}
                      onClick={() => void executeCleanOrphans()}
                    >
                      Delete {orphanList.length} File{orphanList.length > 1 ? "s" : ""}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>,
          getLoreweftPortalTarget()
        )}
    </div>
  );
}
