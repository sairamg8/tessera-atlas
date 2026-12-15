import { useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, Search, Zap } from "lucide-react";
import { collectUnifiedSearchEntries, type UnifiedSearchEntry } from "./atlasBridge";

interface AtlasCommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onSelectEntry: (entry: UnifiedSearchEntry) => void;
  onSendNoteToTessera: () => void;
  onPromoteTaskToLoreweft: () => void;
}

export function AtlasCommandPalette({
  open,
  onClose,
  onSelectEntry,
  onSendNoteToTessera,
  onPromoteTaskToLoreweft
}: AtlasCommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelectedIdx(0);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  const results = useMemo(() => {
    if (!open) return [];
    const all = collectUnifiedSearchEntries();
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (terms.length === 0) return all.slice(0, 20);
    // Every term must appear somewhere in title or subtitle, in any order ("api task" finds "TSK-4 · API task").
    return all
      .filter((e) => {
        const hay = `${e.title} ${e.subtitle}`.toLowerCase();
        return terms.every((t) => hay.includes(t));
      })
      .slice(0, 24);
  }, [open, query]);

  if (!open) return null;

  return (
    <div className="atlas-palette-backdrop" onClick={onClose}>
      <div className="atlas-palette-card" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Tessera Atlas Unified Search">
        <div className="atlas-palette-head">
          <Search size={17} opacity={0.7} />
          <input
            autoFocus
            className="atlas-palette-input"
            placeholder="Search Action tasks, whiteboards & Knowledge notes..."
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setSelectedIdx((i) => Math.max(0, Math.min(results.length - 1, i + 1)));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSelectedIdx((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter" && !e.nativeEvent.isComposing && results[selectedIdx]) {
                e.preventDefault();
                onSelectEntry(results[selectedIdx]);
                onClose();
              }
            }}
          />
        </div>
        <div className="atlas-palette-list" role="listbox" aria-label="Search results">
          <button
            type="button"
            className="atlas-palette-row"
            onClick={() => {
              onSendNoteToTessera();
              onClose();
            }}
          >
            <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Zap size={15} />
              <span>Send active Loreweft note → Action task (Tessera)</span>
            </span>
            <span className="atlas-palette-badge">Bridge</span>
          </button>
          <button
            type="button"
            className="atlas-palette-row"
            onClick={() => {
              onPromoteTaskToLoreweft();
              onClose();
            }}
          >
            <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <BookOpen size={15} />
              <span>Promote active Tessera task → Loreweft note</span>
            </span>
            <span className="atlas-palette-badge is-loreweft">Bridge</span>
          </button>

          {results.length === 0 && query.trim() && (
            <div className="atlas-palette-row" role="status" style={{ opacity: 0.7, cursor: "default" }}>
              No matches for “{query.trim()}”
            </div>
          )}
          {results.map((entry, idx) => (
            <button
              key={entry.id}
              type="button"
              role="option"
              aria-selected={idx === selectedIdx}
              ref={(el) => {
                if (el && idx === selectedIdx) el.scrollIntoView({ block: "nearest" });
              }}
              onMouseMove={() => setSelectedIdx(idx)}
              className={`atlas-palette-row ${idx === selectedIdx ? "is-selected" : ""}`}
              onClick={() => {
                onSelectEntry(entry);
                onClose();
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 13.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {entry.title}
                </div>
                <div style={{ fontSize: 11.5, opacity: 0.68 }}>{entry.subtitle}</div>
              </div>
              <span className={`atlas-palette-badge ${entry.source === "loreweft" ? "is-loreweft" : ""}`}>
                {entry.source === "loreweft" ? "Vault" : "Action"}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
