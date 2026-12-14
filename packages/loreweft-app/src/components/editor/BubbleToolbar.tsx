import { useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import {
  Bold,
  Check,
  Code,
  Heading1,
  Heading2,
  Highlighter,
  Italic,
  Link2,
  Strikethrough,
  Underline,
  Unlink,
} from "lucide-react";

interface BubbleToolbarProps {
  editor: Editor;
}

const HIGHLIGHT_COLORS = [
  { label: "Warm Amber", color: "rgba(217, 147, 76, 0.34)" },
  { label: "Soft Mint", color: "rgba(74, 163, 139, 0.30)" },
  { label: "Calm Sky", color: "rgba(92, 158, 196, 0.30)" },
  { label: "Gentle Rose", color: "rgba(200, 93, 107, 0.28)" },
  { label: "Soft Violet", color: "rgba(134, 104, 199, 0.28)" },
];

export function BubbleToolbar({ editor }: BubbleToolbarProps) {
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [colorOpen, setColorOpen] = useState(false);
  const [, setTick] = useState(0);
  const linkOpenRef = useRef(false);
  linkOpenRef.current = linkOpen;
  const blurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (linkOpen && blurTimerRef.current) {
      clearTimeout(blurTimerRef.current);
      blurTimerRef.current = null;
    }
  }, [linkOpen]);

  useEffect(() => {
    const update = () => {
      const { from, to, empty } = editor.state.selection;
      if (empty) {
        setCoords(null);
        setLinkOpen(false);
        setColorOpen(false);
        return;
      }
      if (!editor.isFocused && !linkOpenRef.current) {
        setCoords(null);
        return;
      }
      try {
        const start = editor.view.coordsAtPos(from);
        const end = editor.view.coordsAtPos(to);
        const centerX = (start.left + end.right) / 2;
        const maxHalf = Math.max(80, Math.min(220, (window.innerWidth - 16) / 2));
        const topbarEl = document.querySelector<HTMLElement>(".topbar");
        const atlasBarEl = document.querySelector<HTMLElement>(".atlas-bar");
        const topbarBottom = topbarEl && topbarEl.offsetHeight > 0 ? topbarEl.getBoundingClientRect().bottom : 0;
        const atlasBottom = atlasBarEl && atlasBarEl.offsetHeight > 0 ? atlasBarEl.getBoundingClientRect().bottom : 0;
        const minTop = Math.max(54, Math.max(topbarBottom, atlasBottom) + 8);
        setCoords({
          top: Math.max(minTop, start.top - 48),
          left: Math.max(maxHalf + 8, Math.min(window.innerWidth - maxHalf - 8, centerX)),
        });
        setTick((t) => t + 1);
      } catch {
        setCoords(null);
      }
    };

    const handleBlur = () => {
      if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
      blurTimerRef.current = setTimeout(() => {
        blurTimerRef.current = null;
        if (!linkOpenRef.current) {
          setCoords(null);
          setColorOpen(false);
        }
      }, 150);
    };

    editor.on("selectionUpdate", update);
    editor.on("transaction", update);
    editor.on("blur", handleBlur);
    window.addEventListener("scroll", update, true);
    window.visualViewport?.addEventListener("resize", update);
    return () => {
      if (blurTimerRef.current) {
        clearTimeout(blurTimerRef.current);
        blurTimerRef.current = null;
      }
      editor.off("selectionUpdate", update);
      editor.off("transaction", update);
      editor.off("blur", handleBlur);
      window.removeEventListener("scroll", update, true);
      window.visualViewport?.removeEventListener("resize", update);
    };
  }, [editor]);

  if (!coords) return null;

  const actions = [
    {
      id: "h1",
      title: "Heading 1",
      active: editor.isActive("heading", { level: 1 }),
      icon: Heading1,
      run: () => editor.chain().focus().toggleHeading({ level: 1 }).run(),
    },
    {
      id: "h2",
      title: "Heading 2",
      active: editor.isActive("heading", { level: 2 }),
      icon: Heading2,
      run: () => editor.chain().focus().toggleHeading({ level: 2 }).run(),
    },
    {
      id: "bold",
      title: "Bold (⌘B)",
      active: editor.isActive("bold"),
      icon: Bold,
      run: () => editor.chain().focus().toggleBold().run(),
    },
    {
      id: "italic",
      title: "Italic (⌘I)",
      active: editor.isActive("italic"),
      icon: Italic,
      run: () => editor.chain().focus().toggleItalic().run(),
    },
    {
      id: "underline",
      title: "Underline (⌘U)",
      active: editor.isActive("underline"),
      icon: Underline,
      run: () => editor.chain().focus().toggleUnderline().run(),
    },
    {
      id: "strike",
      title: "Strikethrough",
      active: editor.isActive("strike"),
      icon: Strikethrough,
      run: () => editor.chain().focus().toggleStrike().run(),
    },
    {
      id: "code",
      title: "Inline Code",
      active: editor.isActive("code"),
      icon: Code,
      run: () => editor.chain().focus().toggleCode().run(),
    },
  ];

  const applyLink = () => {
    const trimmed = linkUrl.trim();
    if (!trimmed) {
      editor.chain().focus().unsetLink().run();
    } else {
      const href = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
    }
    setLinkOpen(false);
    setLinkUrl("");
  };

  return (
    <div
      className="affine-bubble-toolbar"
      style={{
        position: "fixed",
        top: coords.top,
        left: coords.left,
        transform: "translateX(-50%)",
        zIndex: 85,
        display: "flex",
        alignItems: "center",
        gap: 2,
        maxWidth: "calc(100vw - 16px)",
        overflow: "visible",
      }}
      onMouseDown={(e) => {
        if ((e.target as HTMLElement).tagName !== "INPUT") e.preventDefault();
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 2, overflowX: "auto", maxWidth: "calc(100vw - 88px)" }}>
        {actions.map((a) => {
          const Icon = a.icon;
          return (
            <button
              key={a.id}
              title={a.title}
              onClick={a.run}
              className={`affine-bubble-btn ${a.active ? "active" : ""}`}
            >
              <Icon size={14} />
            </button>
          );
        })}
      </div>

      {/* Multi-color Highlight Picker */}
      <div style={{ position: "relative" }}>
        <button
          title="Highlight Color"
          onClick={() => {
            setColorOpen((v) => !v);
            setLinkOpen(false);
          }}
          className={`affine-bubble-btn ${editor.isActive("highlight") ? "active" : ""}`}
        >
          <Highlighter size={14} />
        </button>
        {colorOpen && (
          <div
            className="affine-floating-menu"
            style={{
              position: "absolute",
              top: 34,
              left: "50%",
              transform: "translateX(-50%)",
              display: "flex",
              alignItems: "center",
              gap: 6,
              padding: "6px 8px",
            }}
          >
            {HIGHLIGHT_COLORS.map((hc) => (
              <button
                key={hc.label}
                title={hc.label}
                onClick={() => {
                  editor.chain().focus().toggleHighlight({ color: hc.color }).run();
                  setColorOpen(false);
                }}
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: "50%",
                  background: hc.color,
                  border: "1px solid var(--border-strong)",
                  cursor: "pointer",
                }}
              />
            ))}
            <button
              title="Clear Highlight"
              onClick={() => {
                editor.chain().focus().unsetHighlight().run();
                setColorOpen(false);
              }}
              style={{
                fontSize: "var(--text-micro)",
                padding: "2px 5px",
                borderRadius: 4,
                border: "1px solid var(--border-subtle)",
                background: "var(--bg-surface)",
                cursor: "pointer",
              }}
            >
              ×
            </button>
          </div>
        )}
      </div>

      {/* Hyperlink Editor */}
      <button
        title={editor.isActive("link") ? "Edit / Remove Link" : "Add Link"}
        onClick={() => {
          const prev = (editor.getAttributes("link").href as string | undefined) ?? "";
          setLinkUrl(prev);
          setLinkOpen((v) => !v);
          setColorOpen(false);
        }}
        className={`affine-bubble-btn ${editor.isActive("link") ? "active" : ""}`}
      >
        <Link2 size={14} />
      </button>

      {linkOpen && (
        <div
          className="affine-floating-menu"
          style={{
            position: "absolute",
            top: 36,
            right: 0,
            display: "flex",
            alignItems: "center",
            gap: 4,
            padding: 6,
          }}
        >
          <input
            autoFocus
            type="url"
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                applyLink();
              }
            }}
            placeholder="https://…"
            style={{
              width: 180,
              padding: "4px 7px",
              borderRadius: 6,
              border: "1px solid var(--border-subtle)",
              background: "var(--bg-surface)",
              fontSize: "var(--text-meta)",
              outline: "none",
            }}
          />
          <button className="affine-bubble-btn active" onClick={applyLink} title="Apply Link">
            <Check size={13} />
          </button>
          {editor.isActive("link") && (
            <button
              className="affine-bubble-btn"
              onClick={() => {
                editor.chain().focus().unsetLink().run();
                setLinkOpen(false);
              }}
              title="Remove Link"
            >
              <Unlink size={13} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
