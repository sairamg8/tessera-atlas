import { useEffect, useRef, useState } from "react";
import { useLoreweftPaneActive } from "../../lib/paneActiveContext";
import { SLASH_COMMANDS, type MediaUploadKind, type SlashCommandItem } from "./slashCommands";
import type { Editor } from "@tiptap/react";

export type { MediaUploadKind, SlashCommandItem } from "./slashCommands";
export { SLASH_COMMANDS } from "./slashCommands";

interface SlashMenuProps {
  editor: Editor;
  open: boolean;
  query: string;
  position: { top: number; left: number };
  slashRange: { from: number; to: number } | null;
  onClose: () => void;
  onOpenWikilink: () => void;
  onUploadMedia?: (kind: MediaUploadKind) => void;
}

export function SlashMenu({
  editor,
  open,
  query,
  position,
  slashRange,
  onClose,
  onOpenWikilink,
  onUploadMedia,
}: SlashMenuProps) {
  const isPaneActive = useLoreweftPaneActive();
  const [selectedIndex, setSelectedIndex] = useState(0);
  const menuRef = useRef<HTMLDivElement>(null);

  const groups: Array<"Basic" | "Media" | "Structured" | "Knowledge"> = [
    "Basic",
    "Media",
    "Structured",
    "Knowledge",
  ];

  const q = query.trim().toLowerCase();
  const filteredRaw = SLASH_COMMANDS.filter(
    (c) =>
      !q ||
      c.label.toLowerCase().includes(q) ||
      c.desc.toLowerCase().includes(q) ||
      c.keywords.some((k) => k.includes(q))
  );
  const orderedFiltered = groups.flatMap((g) => filteredRaw.filter((i) => i.group === g));

  useEffect(() => {
    setSelectedIndex(0);
  }, [query, open]);

  useEffect(() => {
    if (!open || !menuRef.current) return;
    const activeEl = menuRef.current.querySelector(".affine-menu-item.selected");
    if (activeEl) {
      activeEl.scrollIntoView({ block: "nearest" });
    }
  }, [selectedIndex, open]);

  const execute = (item: SlashCommandItem) => {
    if (slashRange) {
      editor.chain().focus().deleteRange(slashRange).run();
    }
    item.run(editor, onOpenWikilink, onUploadMedia);
    onClose();
  };

  useEffect(() => {
    if (!isPaneActive || !open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        setSelectedIndex((i) => (orderedFiltered.length ? (i + 1) % orderedFiltered.length : 0));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        setSelectedIndex((i) =>
          orderedFiltered.length ? (i - 1 + orderedFiltered.length) % orderedFiltered.length : 0
        );
      } else if (e.key === "Enter") {
        if (orderedFiltered[selectedIndex]) {
          e.preventDefault();
          e.stopPropagation();
          execute(orderedFiltered[selectedIndex]);
        }
      } else if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isPaneActive, open, orderedFiltered, selectedIndex, slashRange]);

  if (!open) return null;

  let flatIdx = -1;
  const vvHeight = window.visualViewport?.height ?? window.innerHeight;
  const vvTop = window.visualViewport?.offsetTop ?? 0;
  const menuHeight = Math.min(340, Math.max(160, vvHeight - 80));
  const spaceBelow = vvTop + vvHeight - (position.top + 8) - 12;
  const clampedTop =
    spaceBelow < 180 && position.top - 28 - vvTop > spaceBelow
      ? Math.max(vvTop + 12, position.top - 28 - Math.min(menuHeight, position.top - 28 - vvTop - 12))
      : Math.max(vvTop + 12, Math.min(position.top + 8, vvTop + vvHeight - menuHeight - 12));
  const clampedLeft = Math.max(12, Math.min(position.left, window.innerWidth - 296));

  return (
    <div
      ref={menuRef}
      data-editor-popup="true"
      className="affine-floating-menu"
      style={{
        position: "fixed",
        top: clampedTop,
        left: clampedLeft,
        width: 280,
        maxWidth: "calc(100vw - 24px)",
        maxHeight: menuHeight,
        overflowY: "auto",
        zIndex: 80,
      }}
      onMouseDown={(e) => e.preventDefault()}
    >
      {orderedFiltered.length === 0 ? (
        <div style={{ padding: "12px 14px", fontSize: "var(--text-meta)", color: "var(--text-muted)" }}>
          No matching block for “/{query}”
        </div>
      ) : (
        groups.map((group) => {
          const items = orderedFiltered.filter((i) => i.group === group);
          if (items.length === 0) return null;
          return (
            <div key={group} style={{ padding: "4px 6px" }}>
              <div
                style={{
                  padding: "4px 8px",
                  fontSize: "var(--text-micro)",
                  fontWeight: 600,
                  textTransform: "uppercase",
                  letterSpacing: "0.06em",
                  color: "var(--text-muted)",
                }}
              >
                {group}
              </div>
              {items.map((item) => {
                flatIdx += 1;
                const isSelected = flatIdx === selectedIndex;
                const Icon = item.icon;
                const currentIdx = flatIdx;
                return (
                  <button
                    key={item.id}
                    onMouseEnter={() => setSelectedIndex(currentIdx)}
                    onClick={() => execute(item)}
                    className={`affine-menu-item ${isSelected ? "selected" : ""}`}
                  >
                    <span className="affine-menu-icon">
                      <Icon size={15} />
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 500, fontSize: "var(--fs-secondary)", color: "var(--text-primary)" }}>
                        {item.label}
                      </div>
                      <div style={{ fontSize: "var(--text-micro)", color: "var(--text-muted)" }}>{item.desc}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          );
        })
      )}
    </div>
  );
}
