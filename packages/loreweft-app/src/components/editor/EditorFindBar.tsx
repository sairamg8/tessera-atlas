import type { RefObject } from "react";
import { Search, X } from "lucide-react";

interface EditorFindBarProps {
  inputRef: RefObject<HTMLInputElement | null>;
  findQuery: string;
  replaceQuery: string;
  matchCount: number;
  onChangeFind: (v: string) => void;
  onChangeReplace: (v: string) => void;
  onReplaceAll: () => void;
  onClose: () => void;
}

export function EditorFindBar({
  inputRef,
  findQuery,
  replaceQuery,
  matchCount,
  onChangeFind,
  onChangeReplace,
  onReplaceAll,
  onClose,
}: EditorFindBarProps) {
  return (
    <div
      style={{
        position: "sticky",
        top: 8,
        zIndex: 45,
        maxWidth: 680,
        margin: "0 auto 14px",
        padding: "8px 12px",
        borderRadius: 10,
        background: "var(--bg-elevated)",
        border: "1px solid var(--border-subtle)",
        boxShadow: "var(--shadow-md)",
        display: "flex",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 6,
        fontSize: "var(--text-meta)",
      }}
    >
      <Search size={13} style={{ color: "var(--text-muted)" }} />
      <input
        ref={inputRef}
        autoFocus
        value={findQuery}
        onChange={(e) => onChangeFind(e.target.value)}
        placeholder="Find in note…"
        style={{
          flex: 1,
          minWidth: 120,
          padding: "4px 8px",
          borderRadius: 6,
          border: "1px solid var(--border-subtle)",
          background: "var(--bg-surface)",
          outline: "none",
        }}
      />
      <span
        className="lw-tabular"
        style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-micro)", color: "var(--text-muted)" }}
      >
        {matchCount} match{matchCount === 1 ? "" : "es"}
      </span>
      <input
        value={replaceQuery}
        onChange={(e) => onChangeReplace(e.target.value)}
        placeholder="Replace with…"
        style={{
          flex: 1,
          minWidth: 120,
          padding: "4px 8px",
          borderRadius: 6,
          border: "1px solid var(--border-subtle)",
          background: "var(--bg-surface)",
          outline: "none",
        }}
      />
      <button
        type="button"
        className="icon-btn bordered"
        disabled={matchCount === 0}
        onClick={onReplaceAll}
        style={{ minHeight: 32, fontSize: "var(--text-meta)" }}
      >
        Replace All
      </button>
      <button type="button" className="icon-btn" onClick={onClose} title="Close (Esc)">
        <X size={14} />
      </button>
    </div>
  );
}
