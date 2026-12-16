import { useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import {
  Check,
  Baseline,
  Link2,
  Unlink,
} from "lucide-react";

import { buildBubbleActions } from "./bubbleActions";
import { HighlightMenu } from "./HighlightMenu";

interface BubbleToolbarProps {
  editor: Editor;
}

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

  const actions = buildBubbleActions(editor);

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
          title="Text colour & highlight"
          onClick={() => {
            setColorOpen((v) => !v);
            setLinkOpen(false);
          }}
          className={`affine-bubble-btn ${editor.isActive("highlight") || editor.isActive("textColor") ? "active" : ""}`}
        >
          <Baseline size={14} />
        </button>
        {colorOpen && <HighlightMenu editor={editor} onClose={() => setColorOpen(false)} />}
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
