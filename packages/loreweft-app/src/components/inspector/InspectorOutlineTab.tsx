import { extractHeadings } from "../../lib/markdown";
import type { VaultNote } from "../../types/vault";

export function InspectorOutlineTab({ note, closeOnMobile }: { note: VaultNote; closeOnMobile: () => void }) {
  const headings = extractHeadings(note.body);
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
  );
}
