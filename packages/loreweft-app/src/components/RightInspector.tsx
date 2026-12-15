import { useState } from "react";
import { ArrowUpRight, BookmarkPlus, History, Info, Link2, ListTree, RotateCcw, Trash2, X } from "lucide-react";
import { extractHeadings, extractWikilinks, formatRelativeTime } from "../lib/markdown";
import { useVaultStore } from "../store/useVaultStore";

type InspectorTab = "info" | "outline" | "history";

export function RightInspector() {
  const {
    notes,
    checkpoints,
    activeNoteId,
    setActiveNote,
    setInspectorOpen,
    saveCheckpoint,
    restoreCheckpoint,
    deleteCheckpoint,
    createNote,
  } = useVaultStore();

  const [tab, setTab] = useState<InspectorTab>("info");
  const [confirmRestoreId, setConfirmRestoreId] = useState<string | null>(null);

  const closeOnMobile = () => {
    if (window.innerWidth <= 900) setInspectorOpen(false);
  };

  const activeNotes = notes.filter((n) => !n.trashedAt);
  const note = activeNotes.find((n) => n.id === activeNoteId) ?? activeNotes[0];
  if (!note) return null;

  const backlinks = activeNotes.filter(
    (other) =>
      other.id !== note.id &&
      extractWikilinks(other.body).some((t) => t.toLowerCase() === note.title.toLowerCase())
  );

  const outgoingTargets = Array.from(new Set(extractWikilinks(note.body)));

  const unlinkedMentions =
    note.title.trim().length >= 3
      ? activeNotes.filter(
          (other) =>
            other.id !== note.id &&
            !backlinks.some((b) => b.id === other.id) &&
            other.body.toLowerCase().includes(note.title.toLowerCase())
        )
      : [];

  const headings = extractHeadings(note.body);
  const noteCheckpoints = checkpoints.filter((c) => c.noteId === note.id);

  const words = note.body.trim() ? note.body.trim().split(/\s+/).length : 0;
  const chars = note.body.length;
  const readMins = Math.max(1, Math.ceil(words / 220));

  const scrollToHeading = (headingText: string, occurrenceIdx: number) => {
    const els = Array.from(
      document.querySelectorAll(
        ".affine-prosemirror h1, .affine-prosemirror h2, .affine-prosemirror h3, .affine-prosemirror h4, .affine-prosemirror h5, .affine-prosemirror h6"
      )
    );
    const matches = els.filter((el) => el.textContent?.trim().toLowerCase() === headingText.toLowerCase());
    const match = matches[occurrenceIdx] ?? matches[0];
    if (match) {
      match.scrollIntoView({ behavior: "smooth", block: "center" });
      closeOnMobile();
    }
  };

  return (
    <aside className="inspector">
      {/* Tabbed Inspector Header (W9) */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 4,
          padding: "8px 10px",
          borderBottom: "1px solid var(--border-subtle)",
        }}
      >
        {(
          [
            { id: "info", label: "Info", Icon: Info },
            { id: "outline", label: "Outline", Icon: ListTree },
            { id: "history", label: "History", Icon: History },
          ] as const
        ).map(({ id, label, Icon }) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`icon-btn ${tab === id ? "active" : ""}`}
            style={{ flex: 1, height: 28, fontSize: "var(--text-meta)" }}
          >
            <Icon size={13} />
            <span>{label}</span>
          </button>
        ))}
        <button
          type="button"
          className="icon-btn inspector-close-btn"
          onClick={() => setInspectorOpen(false)}
          aria-label="Close Page Inspector"
          title="Close Inspector"
        >
          <X size={16} />
        </button>
      </div>

      <div
        style={{
          flex: 1,
          overflowY: "auto",
          padding: 14,
          display: "grid",
          gap: 20,
          alignContent: "start",
          fontSize: "var(--text-meta)",
        }}
      >
        {tab === "info" && (
          <>
            {/* Live Document Stats */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(3, 1fr)",
                gap: 6,
                padding: 8,
                borderRadius: 9,
                border: "1px solid var(--border-subtle)",
                background: "var(--bg-surface)",
                textAlign: "center",
              }}
            >
              <div>
                <div className="lw-tabular" style={{ fontWeight: 700, fontSize: "var(--fs-secondary)", fontFamily: "var(--font-mono)" }}>{words}</div>
                <div style={{ fontSize: "var(--text-micro)", color: "var(--text-muted)" }}>Words</div>
              </div>
              <div>
                <div className="lw-tabular" style={{ fontWeight: 700, fontSize: "var(--fs-secondary)", fontFamily: "var(--font-mono)" }}>{chars}</div>
                <div style={{ fontSize: "var(--text-micro)", color: "var(--text-muted)" }}>Chars</div>
              </div>
              <div>
                <div className="lw-tabular" style={{ fontWeight: 700, fontSize: "var(--fs-secondary)", fontFamily: "var(--font-mono)" }}>{readMins}m</div>
                <div style={{ fontSize: "var(--text-micro)", color: "var(--text-muted)" }}>Read</div>
              </div>
            </div>

            {/* Backlinks */}
            <div>
              <div
                style={{
                  fontSize: "var(--text-micro)",
                  fontWeight: 600,
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                  color: "var(--text-muted)",
                  marginBottom: 8,
                }}
              >
                Backlinks ({backlinks.length})
              </div>
              {backlinks.length === 0 ? (
                <div style={{ color: "var(--text-muted)", fontStyle: "italic" }}>No incoming links yet.</div>
              ) : (
                <div style={{ display: "grid", gap: 6 }}>
                  {backlinks.map((b) => (
                    <button
                      key={b.id}
                      onClick={() => {
                        setActiveNote(b.id, true);
                        closeOnMobile();
                      }}
                      style={{
                        textAlign: "left",
                        padding: "10px 10px",
                        minHeight: 44,
                        borderRadius: 8,
                        border: "1px solid var(--border-subtle)",
                        background: "var(--bg-surface)",
                        cursor: "pointer",
                      }}
                    >
                      <div style={{ fontWeight: 500, color: "var(--text-primary)", overflowWrap: "anywhere" }}>{b.title}</div>
                      <div style={{ fontSize: "var(--text-micro)", color: "var(--text-muted)", marginTop: 2 }}>
                        {b.folder} · {formatRelativeTime(b.updatedAt)}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Outgoing Links */}
            <div>
              <div
                style={{
                  fontSize: "var(--text-micro)",
                  fontWeight: 600,
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                  color: "var(--text-muted)",
                  marginBottom: 8,
                }}
              >
                Outgoing Links ({outgoingTargets.length})
              </div>
              {outgoingTargets.length === 0 ? (
                <div style={{ color: "var(--text-muted)", fontStyle: "italic" }}>
                  Type <code>[[</code> to link another note.
                </div>
              ) : (
                <div style={{ display: "grid", gap: 5 }}>
                  {outgoingTargets.map((target) => {
                    const cleanTarget = target.split("#")[0].trim();
                    const matched = activeNotes.find(
                      (n) => n.title.toLowerCase() === cleanTarget.toLowerCase()
                    );
                    return (
                      <button
                        key={target}
                        onClick={() => {
                          if (matched) setActiveNote(matched.id, true);
                          else createNote(note.folder || "Inbox", cleanTarget, true);
                          closeOnMobile();
                        }}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 6,
                          minHeight: 40,
                          padding: "7px 9px",
                          borderRadius: 7,
                          border: "1px solid var(--border-subtle)",
                          background: "var(--bg-surface)",
                          color: matched ? "var(--link)" : "var(--text-muted)",
                          cursor: "pointer",
                          fontSize: "var(--text-meta)",
                        }}
                      >
                        <span style={{ display: "flex", alignItems: "center", gap: 5, minWidth: 0 }}>
                          <Link2 size={12} style={{ flexShrink: 0 }} />
                          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {target}
                          </span>
                        </span>
                        <ArrowUpRight size={12} style={{ flexShrink: 0 }} />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Unlinked Mentions */}
            {unlinkedMentions.length > 0 && (
              <div>
                <div
                  style={{
                    fontSize: "var(--text-micro)",
                    fontWeight: 600,
                    textTransform: "uppercase",
                    letterSpacing: "0.05em",
                    color: "var(--text-muted)",
                    marginBottom: 8,
                  }}
                >
                  Unlinked Mentions ({unlinkedMentions.length})
                </div>
                <div style={{ display: "grid", gap: 5 }}>
                  {unlinkedMentions.map((u) => (
                    <button
                      key={u.id}
                      onClick={() => {
                        setActiveNote(u.id, true);
                        closeOnMobile();
                      }}
                      style={{
                        textAlign: "left",
                        minHeight: 40,
                        padding: "7px 9px",
                        borderRadius: 7,
                        border: "1px dashed var(--border-subtle)",
                        background: "transparent",
                        color: "var(--text-secondary)",
                        cursor: "pointer",
                        fontSize: "var(--text-meta)",
                        overflowWrap: "anywhere",
                      }}
                    >
                      {u.title}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        {tab === "outline" && (
          <div>
            <div
              style={{
                fontSize: "var(--text-micro)",
                fontWeight: 600,
                textTransform: "uppercase",
                letterSpacing: "0.05em",
                color: "var(--text-muted)",
                marginBottom: 8,
              }}
            >
              Document Outline ({headings.length})
            </div>
            {headings.length === 0 ? (
              <div style={{ color: "var(--text-muted)", fontStyle: "italic" }}>No headings yet</div>
            ) : (
              <div style={{ display: "grid", gap: 2 }}>
                {headings.map((h, idx) => {
                  const occ = headings
                    .slice(0, idx)
                    .filter((prev) => prev.text.toLowerCase() === h.text.toLowerCase()).length;
                  return (
                    <button
                      key={h.lineIndex}
                      onClick={() => scrollToHeading(h.text, occ)}
                      style={{
                        textAlign: "left",
                        minHeight: 38,
                        padding: "6px 6px",
                        paddingLeft: 6 + (h.level - 1) * 10,
                        border: "none",
                        borderRadius: 6,
                        background: "transparent",
                        color: "var(--text-secondary)",
                        cursor: "pointer",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {h.text}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {tab === "history" && (
          <div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: 10,
              }}
            >
              <span
                style={{
                  fontSize: "var(--text-micro)",
                  fontWeight: 600,
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                  color: "var(--text-muted)",
                }}
              >
                Checkpoints ({noteCheckpoints.length})
              </span>
              <button
                className="icon-btn bordered"
                style={{ height: 24, fontSize: "var(--text-micro)", padding: "0 7px" }}
                onClick={() => saveCheckpoint(note.id)}
                title="Save local snapshot of this note"
              >
                <BookmarkPlus size={12} /> Save
              </button>
            </div>
            <div style={{ display: "grid", gap: 6, fontSize: "var(--text-micro)", color: "var(--text-secondary)" }}>
              <div
                style={{
                  padding: "7px 9px",
                  borderRadius: 8,
                  background: "var(--bg-surface)",
                  border: "1px solid var(--border-subtle)",
                  display: "flex",
                  justifyContent: "space-between",
                }}
              >
                <span style={{ color: "var(--text-primary)", fontWeight: 500 }}>Current</span>
                <span>{formatRelativeTime(note.updatedAt)}</span>
              </div>
              {noteCheckpoints.map((cp) => (
                <div
                  key={cp.id}
                  style={{
                    padding: "7px 9px",
                    borderRadius: 8,
                    border: "1px solid var(--border-subtle)",
                    display: "grid",
                    gap: 6,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontWeight: 500,
                          color: "var(--text-primary)",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {cp.label}
                      </div>
                      <div style={{ fontSize: "var(--text-micro)", color: "var(--text-muted)" }}>
                        {formatRelativeTime(cp.createdAt)}
                      </div>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
                      <button
                        className="icon-btn"
                        style={{ padding: 4 }}
                        onClick={() => setConfirmRestoreId(confirmRestoreId === cp.id ? null : cp.id)}
                        title="Restore this snapshot"
                        aria-label={`Restore ${cp.label}`}
                      >
                        <RotateCcw size={13} />
                      </button>
                      <button
                        className="icon-btn"
                        style={{ padding: 4, color: "var(--text-muted)" }}
                        onClick={() => deleteCheckpoint(cp.id)}
                        title="Delete snapshot"
                        aria-label={`Delete ${cp.label}`}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                  {confirmRestoreId === cp.id && (
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, paddingTop: 4, borderTop: "1px solid var(--border-subtle)" }}>
                      <span style={{ fontSize: "var(--text-micro)", color: "var(--text-secondary)" }}>Replace current text?</span>
                      <div style={{ display: "flex", gap: 4 }}>
                        <button
                          className="icon-btn bordered"
                          style={{ padding: "2px 6px", fontSize: "var(--text-micro)" }}
                          onClick={() => setConfirmRestoreId(null)}
                        >
                          Cancel
                        </button>
                        <button
                          className="icon-btn bordered active"
                          style={{ padding: "2px 8px", fontSize: "var(--text-micro)", fontWeight: 600 }}
                          onClick={() => {
                            saveCheckpoint(note.id, "Before restore");
                            restoreCheckpoint(cp.id);
                            setConfirmRestoreId(null);
                          }}
                        >
                          Restore
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
