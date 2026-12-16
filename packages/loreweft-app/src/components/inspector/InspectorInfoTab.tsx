import { ArrowUpRight, Link2 } from "lucide-react";
import { extractWikilinks, formatRelativeTime } from "../../lib/markdown";
import type { VaultStore } from "../../store/vaultTypes";
import type { VaultNote } from "../../types/vault";

interface Props {
  note: VaultNote;
  activeNotes: VaultNote[];
  setActiveNote: VaultStore["setActiveNote"];
  createNote: VaultStore["createNote"];
  closeOnMobile: () => void;
}

export function InspectorInfoTab({ note, activeNotes, setActiveNote, createNote, closeOnMobile }: Props) {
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
  const words = note.body.trim() ? note.body.trim().split(/\s+/).length : 0;
  const chars = note.body.length;
  const readMins = Math.max(1, Math.ceil(words / 220));

  return (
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
  );
}
