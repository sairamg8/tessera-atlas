import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AtlasSelect } from "@atlas/theme/AtlasSelect";
import {
  ArrowRight,
  ArrowUpDown,
  Bookmark,
  Check,
  Pencil,
  Plus,
  Search,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { registerLoreweftBackHandler } from "../lib/backStack";
import { extractWikilinks } from "../lib/markdown";
import { useLoreweftPaneActive } from "../lib/paneActiveContext";
import { getLoreweftPortalTarget } from "../lib/portalHost";
import { STATUS_ORDER, useVaultStore } from "../store/useVaultStore";
import type { NoteStatus, SavedCollection } from "../types/vault";

export function CollectionsView() {
  const isPaneActive = useLoreweftPaneActive();
  const {
    notes,
    folders,
    savedCollections,
    setActiveNote,
    updateNote,
    createNote,
    deleteNote,
    toggleFavoriteNote,
    addSavedCollection,
    renameSavedCollection,
    deleteSavedCollection,
  } = useVaultStore();
  const [activeColId, setActiveColId] = useState<string>(savedCollections[0]?.id ?? "col_all");
  const [view, setView] = useState<"table" | "board">(() =>
    typeof window !== "undefined" && window.innerWidth <= 768 ? "board" : "table"
  );
  const [filter, setFilter] = useState(() => savedCollections[0]?.filterQuery ?? "");
  const [statusFilter, setStatusFilterState] = useState<NoteStatus | "all">(() => {
    try {
      const saved = localStorage.getItem("loreweft_collections_status_filter_v1");
      if (saved === "backlog" || saved === "in-progress" || saved === "done" || saved === "all") {
        return saved;
      }
    } catch { /* ignore */ }
    return "all";
  });
  const setStatusFilter = (next: NoteStatus | "all") => {
    setStatusFilterState(next);
    try {
      localStorage.setItem("loreweft_collections_status_filter_v1", next);
    } catch { /* ignore */ }
  };
  const [sortBy, setSortBy] = useState<"updatedAt" | "title" | "status">("updatedAt");
  const [sortAsc, setSortAsc] = useState(false);
  const [renamingColId, setRenamingColId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [confirmDeleteCol, setConfirmDeleteCol] = useState<SavedCollection | null>(null);
  const pendingSelectAddedRef = useRef(false);

  const activeCollection = savedCollections.find((c) => c.id === activeColId) ?? savedCollections[0];
  const defaultCreateFolder = folders.includes("Inbox") ? "Inbox" : folders[0] || "Inbox";
  const lastSyncedColIdRef = useRef<string | null>(activeCollection?.id ?? null);

  useEffect(() => {
    if (pendingSelectAddedRef.current && savedCollections.length > 0) {
      pendingSelectAddedRef.current = false;
      const latest = savedCollections[savedCollections.length - 1];
      if (latest) setActiveColId(latest.id);
    }
  }, [savedCollections]);

  useEffect(() => {
    if (activeCollection && lastSyncedColIdRef.current !== activeCollection.id) {
      lastSyncedColIdRef.current = activeCollection.id;
      setFilter(activeCollection.filterQuery ?? "");
    }
  }, [activeCollection]);

  useEffect(() => {
    if (!confirmDeleteCol && !renamingColId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setConfirmDeleteCol(null);
        setRenamingColId(null);
      }
    };
    if (isPaneActive) {
      window.addEventListener("keydown", onKey);
    }
    const offBack = registerLoreweftBackHandler(() => {
      if (confirmDeleteCol) {
        setConfirmDeleteCol(null);
        return true;
      }
      if (renamingColId) {
        setRenamingColId(null);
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
  }, [isPaneActive, confirmDeleteCol, renamingColId]);

  const statusLabel: Record<NoteStatus, string> = {
    backlog: "Backlog",
    "in-progress": "In Progress",
    done: "Done",
  };

  const q = filter.trim().toLowerCase();
  const qTag = q.startsWith("#") ? q.slice(1) : q;
  const filtered = notes
    .filter((n) => !n.trashedAt)
    .filter((n) => {
      if (activeCollection?.onlyFavorites && !n.favorite) return false;
      const effStatus =
        statusFilter !== "all"
          ? statusFilter
          : activeCollection?.filterStatus && activeCollection.filterStatus !== "all"
          ? activeCollection.filterStatus
          : "all";
      if (effStatus !== "all" && n.status !== effStatus) return false;
      if (
        activeCollection?.filterTag &&
        !n.tags.some((t) => t.toLowerCase() === activeCollection.filterTag!.toLowerCase())
      ) {
        return false;
      }
      if (activeCollection?.filterFolder && n.folder !== activeCollection.filterFolder) return false;
      return (
        !q ||
        n.title.toLowerCase().includes(q) ||
        n.folder.toLowerCase().includes(q) ||
        (qTag ? n.tags.some((t) => t.toLowerCase().includes(qTag)) : false)
      );
    })
    .sort((a, b) => {
      let cmp = 0;
      if (sortBy === "title") cmp = a.title.localeCompare(b.title);
      else if (sortBy === "status") cmp = STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status);
      else cmp = a.updatedAt - b.updatedAt;
      return sortAsc ? cmp : -cmp;
    });

  const saveCurrentFilterAsCollection = () => {
    const trimmed = filter.trim();
    const label = trimmed
      ? `Search: ${trimmed}`
      : statusFilter !== "all"
      ? `Status: ${statusLabel[statusFilter]}`
      : activeCollection?.onlyFavorites
      ? "Starred Notes"
      : `Collection #${savedCollections.length + 1}`;
    const isTagSearch = trimmed.startsWith("#") && !trimmed.slice(1).includes(" ");
    pendingSelectAddedRef.current = true;
    addSavedCollection({
      name: label,
      filterStatus:
        statusFilter !== "all" ? statusFilter : activeCollection?.filterStatus ?? "all",
      filterTag: isTagSearch ? trimmed.slice(1) : activeCollection?.filterTag,
      filterFolder: activeCollection?.filterFolder,
      filterQuery: !isTagSearch && trimmed ? trimmed : undefined,
      onlyFavorites: activeCollection?.onlyFavorites,
      viewMode: view === "board" ? "kanban" : "table",
    });
  };

  const commitRenameCollection = () => {
    if (renamingColId && renameDraft.trim()) {
      renameSavedCollection(renamingColId, renameDraft.trim());
    }
    setRenamingColId(null);
  };

  const toggleSort = (col: "updatedAt" | "title" | "status") => {
    if (sortBy === col) setSortAsc((v) => !v);
    else {
      setSortBy(col);
      setSortAsc(col === "title");
    }
  };

  const visibleStatuses =
    statusFilter !== "all"
      ? [statusFilter]
      : activeCollection?.filterStatus && activeCollection.filterStatus !== "all"
      ? [activeCollection.filterStatus]
      : STATUS_ORDER;

  return (
    <div className="collections-shell">
      <div style={{ maxWidth: 1020, margin: "0 auto", display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 18 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: "var(--text-headline)", fontWeight: 650, letterSpacing: "-0.02em" }}>
              Vault Collection — Roadmap &amp; Knowledge
            </h2>
            <p style={{ margin: "4px 0 0", fontSize: "var(--fs-secondary)", color: "var(--text-secondary)" }}>
              Live SQL-style view over YAML frontmatter. Mutating status updates the underlying note directly.
            </p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", width: "100%" }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                flex: "1 1 210px",
                maxWidth: "100%",
                minWidth: 0,
                padding: "4px 10px",
                borderRadius: 8,
                border: "1px solid var(--border-subtle)",
                background: "var(--bg-surface)",
                fontSize: "var(--text-meta)",
              }}
            >
              <Search size={13} style={{ color: "var(--text-muted)", flexShrink: 0 }} />
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filter notes or #tags..."
                style={{ border: "none", background: "transparent", outline: "none", flex: 1, minWidth: 0, width: "100%" }}
              />
            </div>

            <div className="mode-bar">
              <button className={`mode-btn ${view === "table" ? "active" : ""}`} onClick={() => setView("table")}>
                Table
              </button>
              <button className={`mode-btn ${view === "board" ? "active" : ""}`} onClick={() => setView("board")}>
                Kanban Board
              </button>
            </div>

            <button
              onClick={() => createNote(defaultCreateFolder, "")}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                padding: "6px 11px",
                borderRadius: 8,
                border: "none",
                background: "var(--accent)",
                color: "var(--accent-fg)",
                fontSize: "var(--text-meta)",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              <Plus size={13} /> New Note
            </button>
          </div>
        </div>

        {/* Saved Dynamic Collections Strip (W2) */}
        <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
          {savedCollections.map((col) => {
            const active = col.id === activeCollection?.id;
            const isRenaming = renamingColId === col.id;
            return (
              <div
                key={col.id}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  padding: "4px 10px",
                  borderRadius: 999,
                  border: `1px solid ${active ? "var(--accent)" : "var(--border-subtle)"}`,
                  background: active ? "var(--accent-soft)" : "var(--bg-surface)",
                  color: active ? "var(--accent)" : "var(--text-secondary)",
                  fontSize: "var(--text-meta)",
                  fontWeight: active ? 600 : 500,
                }}
              >
                {isRenaming ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      commitRenameCollection();
                    }}
                    style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
                  >
                    <input
                      autoFocus
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onBlur={commitRenameCollection}
                      style={{
                        border: "1px solid var(--accent)",
                        borderRadius: 6,
                        background: "var(--bg-surface)",
                        color: "var(--text-primary)",
                        padding: "1px 6px",
                        width: 110,
                        outline: "none",
                      }}
                    />
                    <button
                      type="submit"
                      style={{ background: "none", border: "none", color: "var(--accent)", cursor: "pointer", padding: 0, display: "inline-flex" }}
                      title="Save view name"
                    >
                      <Check size={12} />
                    </button>
                  </form>
                ) : (
                  <button
                    className="lw-collection-chip-btn"
                    onClick={() => {
                      setActiveColId(col.id);
                      setFilter(col.filterQuery ?? "");
                      setStatusFilter("all");
                      setView(col.viewMode === "kanban" ? "board" : "table");
                    }}
                    onDoubleClick={() => {
                      setRenamingColId(col.id);
                      setRenameDraft(col.name);
                    }}
                    style={{ background: "none", border: "none", color: "inherit", cursor: "pointer", padding: 0, display: "inline-flex", alignItems: "center", gap: 5 }}
                  >
                    <Bookmark size={11} />
                    <span>{col.name}</span>
                  </button>
                )}
                {!isRenaming && active && (
                  <button
                    className="lw-collection-chip-action"
                    onClick={() => {
                      setRenamingColId(col.id);
                      setRenameDraft(col.name);
                    }}
                    title="Rename saved collection"
                    style={{ background: "none", border: "none", color: "var(--text-muted)", cursor: "pointer", padding: 0, display: "inline-flex", alignItems: "center", justifyContent: "center" }}
                  >
                    <Pencil size={12} />
                  </button>
                )}
                {savedCollections.length > 1 && (
                  <button
                    className="lw-collection-chip-action"
                    onClick={() => setConfirmDeleteCol(col)}
                    title="Remove saved collection"
                    style={{ background: "none", border: "none", color: "var(--text-muted)", cursor: "pointer", padding: 0, display: "inline-flex", alignItems: "center", justifyContent: "center" }}
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            );
          })}
          <AtlasSelect<NoteStatus | "all">
            ariaLabel="Filter notes by status"
            value={statusFilter}
            onChange={setStatusFilter}
            options={[
              { value: "all", label: "Status: All" },
              { value: "backlog", label: "Backlog" },
              { value: "in-progress", label: "In Progress" },
              { value: "done", label: "Done" },
            ]}
          />
          <button
            className="icon-btn bordered lw-collection-save-btn"
            onClick={saveCurrentFilterAsCollection}
            style={{ fontSize: "var(--text-meta)" }}
            title="Save current filter as a Dynamic Collection"
          >
            <Plus size={12} /> Save View
          </button>
        </div>

        {view === "table" ? (
          <div
            style={{
              borderRadius: 12,
              border: "1px solid var(--border-subtle)",
              background: "var(--bg-surface)",
              overflowX: "auto",
            }}
          >
            <table className="data-table">
              <thead>
                <tr>
                  <th>
                    <button
                      onClick={() => toggleSort("title")}
                      style={{ background: "none", border: "none", display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer", fontWeight: 500 }}
                    >
                      Title <ArrowUpDown size={11} />
                    </button>
                  </th>
                  <th>Folder</th>
                  <th>
                    <button
                      onClick={() => toggleSort("status")}
                      style={{ background: "none", border: "none", display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer", fontWeight: 500 }}
                    >
                      Status <ArrowUpDown size={11} />
                    </button>
                  </th>
                  <th>Tags</th>
                  <th style={{ textAlign: "right" }}>Links</th>
                  <th style={{ textAlign: "right" }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ textAlign: "center", padding: "32px 16px", color: "var(--text-muted)" }}>
                      No matching notes in this view. Try clearing your filter or create a new note.
                    </td>
                  </tr>
                ) : (
                  filtered.map((n) => (
                    <tr key={n.id}>
                      <td>
                        <button
                          onClick={() => setActiveNote(n.id, true)}
                          style={{
                            background: "none",
                            border: "none",
                            fontWeight: 500,
                            color: "var(--text-primary)",
                            cursor: "pointer",
                            padding: 0,
                            textAlign: "left",
                          }}
                        >
                          {n.title || "Untitled Note"}
                        </button>
                      </td>
                      <td style={{ color: "var(--text-secondary)" }}>{n.folder}</td>
                      <td>
                        <select
                          value={n.status}
                          onChange={(e) => updateNote(n.id, { status: e.target.value as NoteStatus })}
                          style={{
                            padding: "3px 8px",
                            borderRadius: 999,
                            border: "1px solid var(--border-subtle)",
                            background: "var(--bg-app)",
                            cursor: "pointer",
                          }}
                        >
                          {STATUS_ORDER.map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td style={{ color: "var(--link)", fontSize: "var(--text-meta)" }}>
                        {n.tags.map((t) => `#${t}`).join(" ")}
                      </td>
                      <td style={{ textAlign: "right", fontFamily: "var(--font-mono)", color: "var(--text-muted)" }}>
                        {extractWikilinks(n.body).length}
                      </td>
                      <td style={{ textAlign: "right" }}>
                        <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                          <button
                            className="icon-btn"
                            title={n.favorite ? "Unstar note" : "Star note"}
                            onClick={() => toggleFavoriteNote(n.id)}
                            style={{ color: n.favorite ? "var(--status-warn)" : "var(--text-muted)" }}
                          >
                            <Star size={13} fill={n.favorite ? "currentColor" : "none"} />
                          </button>
                          <button
                            className="icon-btn"
                            title="Move note to Trash"
                            onClick={() => deleteNote(n.id)}
                            style={{ color: "var(--text-muted)" }}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="kanban-grid">
            {visibleStatuses.map((status) => {
              const items = filtered.filter((n) => n.status === status);
              return (
                <div
                  key={status}
                  style={{
                    borderRadius: 12,
                    border: "1px solid var(--border-subtle)",
                    background: "var(--bg-sidebar)",
                    padding: 12,
                    display: "grid",
                    gap: 10,
                    alignContent: "start",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "var(--fs-secondary)", fontWeight: 600 }}>
                    <span>{statusLabel[status]}</span>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-micro)", color: "var(--text-muted)" }}>
                        {items.length}
                      </span>
                      <button
                        className="icon-btn"
                        style={{ padding: "0 6px" }}
                        title={`Add note in ${statusLabel[status]}`}
                        onClick={() => createNote(defaultCreateFolder, "", true, status)}
                      >
                        <Plus size={12} />
                      </button>
                    </div>
                  </div>
                  {items.length === 0 ? (
                    <div
                      style={{
                        padding: "14px 10px",
                        borderRadius: 8,
                        border: "1px dashed var(--border-subtle)",
                        fontSize: "var(--text-meta)",
                        color: "var(--text-muted)",
                        textAlign: "center",
                      }}
                    >
                      No {statusLabel[status].toLowerCase()} notes
                    </div>
                  ) : (
                    items.map((n) => (
                      <div
                        key={n.id}
                        style={{
                          padding: 12,
                          borderRadius: 9,
                          border: "1px solid var(--border-subtle)",
                          background: "var(--bg-surface)",
                          display: "grid",
                          gap: 8,
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 6 }}>
                          <button
                            onClick={() => setActiveNote(n.id, true)}
                            style={{
                              background: "none",
                              border: "none",
                              padding: 0,
                              textAlign: "left",
                              fontWeight: 600,
                              fontSize: "var(--fs-secondary)",
                              cursor: "pointer",
                              color: "var(--text-primary)",
                              flex: 1,
                            }}
                          >
                            {n.title || "Untitled Note"}
                          </button>
                          <div style={{ display: "inline-flex", gap: 2 }}>
                            <button
                              className="icon-btn"
                              title={n.favorite ? "Unstar note" : "Star note"}
                              onClick={() => toggleFavoriteNote(n.id)}
                              style={{ color: n.favorite ? "var(--status-warn)" : "var(--text-muted)" }}
                            >
                              <Star size={12} fill={n.favorite ? "currentColor" : "none"} />
                            </button>
                            <button
                              className="icon-btn"
                              title="Move note to Trash"
                              onClick={() => deleteNote(n.id)}
                              style={{ color: "var(--text-muted)" }}
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: "var(--text-micro)", color: "var(--text-secondary)" }}>
                          <span>{n.folder}</span>
                          <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                            <select
                              value={n.status}
                              onChange={(e) => updateNote(n.id, { status: e.target.value as NoteStatus })}
                              aria-label={`Status for ${n.title || "Untitled Note"}`}
                              style={{
                                padding: "2px 6px",
                                borderRadius: 999,
                                border: "1px solid var(--border-subtle)",
                                background: "var(--bg-app)",
                                cursor: "pointer",
                              }}
                            >
                              {STATUS_ORDER.map((s) => (
                                <option key={s} value={s}>
                                  {statusLabel[s]}
                                </option>
                              ))}
                            </select>
                            <button
                              className="icon-btn bordered"
                              style={{ fontSize: "var(--text-micro)" }}
                              onClick={() => {
                                const next = STATUS_ORDER[(STATUS_ORDER.indexOf(n.status) + 1) % STATUS_ORDER.length];
                                updateNote(n.id, { status: next });
                              }}
                              title="Cycle to next status"
                            >
                              <ArrowRight size={11} />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {confirmDeleteCol &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="lw-modal-backdrop" onClick={() => setConfirmDeleteCol(null)}>
            <div className="lw-modal-card" style={{ maxWidth: 400 }} onClick={(e) => e.stopPropagation()}>
              <div className="lw-sheet-handle" aria-hidden="true" />
              <div className="lw-modal-title">Remove Saved Collection?</div>
              <p className="lw-modal-copy">
                Delete saved view <strong>{confirmDeleteCol.name}</strong>? Your underlying notes will not be modified.
              </p>
              <div className="lw-modal-actions">
                <button type="button" className="icon-btn bordered" onClick={() => setConfirmDeleteCol(null)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="icon-btn bordered"
                  style={{ color: "var(--status-warn)", borderColor: "var(--status-warn)" }}
                  onClick={() => {
                    const nextFallback = savedCollections.find((c) => c.id !== confirmDeleteCol.id);
                    deleteSavedCollection(confirmDeleteCol.id);
                    if (activeColId === confirmDeleteCol.id && nextFallback) {
                      setActiveColId(nextFallback.id);
                    }
                    setConfirmDeleteCol(null);
                  }}
                >
                  Remove View
                </button>
              </div>
            </div>
          </div>,
          getLoreweftPortalTarget()
        )}
    </div>
  );
}
