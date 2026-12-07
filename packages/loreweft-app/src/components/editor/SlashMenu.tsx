import { useEffect, useRef, useState } from "react";
import { addDaysToDateStr, formatLocalDate } from "../../lib/dailyTasks";
import { useLoreweftPaneActive } from "../../lib/paneActiveContext";
import type { Editor } from "@tiptap/react";
import {
  Calendar,
  CheckSquare,
  Code2,
  FileAudio,
  FileImage,
  FileText,
  Heading1,
  Heading2,
  Heading3,
  Lightbulb,
  Link2,
  List,
  ListOrdered,
  Minus,
  Paperclip,
  Quote,
  Table,
  Type,
} from "lucide-react";

export type MediaUploadKind = "all" | "image" | "pdf" | "audio";

export interface SlashCommandItem {
  id: string;
  label: string;
  desc: string;
  group: "Basic" | "Media" | "Structured" | "Knowledge";
  keywords: string[];
  icon: typeof Type;
  run: (
    editor: Editor,
    onOpenWikilink: () => void,
    onUploadMedia?: (kind: MediaUploadKind) => void
  ) => void;
}

export const SLASH_COMMANDS: SlashCommandItem[] = [
  {
    id: "text",
    label: "Text",
    desc: "Plain paragraph block",
    group: "Basic",
    keywords: ["p", "paragraph", "text"],
    icon: Type,
    run: (e) => e.chain().focus().setParagraph().run(),
  },
  {
    id: "h1",
    label: "Heading 1",
    desc: "Large section title",
    group: "Basic",
    keywords: ["h1", "heading", "title", "#"],
    icon: Heading1,
    run: (e) => e.chain().focus().toggleHeading({ level: 1 }).run(),
  },
  {
    id: "h2",
    label: "Heading 2",
    desc: "Medium section heading",
    group: "Basic",
    keywords: ["h2", "heading", "subtitle", "##"],
    icon: Heading2,
    run: (e) => e.chain().focus().toggleHeading({ level: 2 }).run(),
  },
  {
    id: "h3",
    label: "Heading 3",
    desc: "Small subsection heading",
    group: "Basic",
    keywords: ["h3", "heading", "###"],
    icon: Heading3,
    run: (e) => e.chain().focus().toggleHeading({ level: 3 }).run(),
  },
  {
    id: "todo",
    label: "To-do List",
    desc: "Track tasks with checkboxes",
    group: "Basic",
    keywords: ["todo", "task", "checkbox", "check", "[]"],
    icon: CheckSquare,
    run: (e) => e.chain().focus().toggleTaskList().run(),
  },
  {
    id: "bullet",
    label: "Bulleted List",
    desc: "Simple unordered list",
    group: "Basic",
    keywords: ["bullet", "list", "ul", "-"],
    icon: List,
    run: (e) => e.chain().focus().toggleBulletList().run(),
  },
  {
    id: "ordered",
    label: "Numbered List",
    desc: "Ordered step-by-step list",
    group: "Basic",
    keywords: ["number", "ordered", "ol", "1."],
    icon: ListOrdered,
    run: (e) => e.chain().focus().toggleOrderedList().run(),
  },
  {
    id: "callout",
    label: "Callout (Tip)",
    desc: "Highlighted tip box",
    group: "Basic",
    keywords: ["callout", "tip", "box"],
    icon: Lightbulb,
    run: (e) =>
      e
        .chain()
        .focus()
        .insertContent({
          type: "callout",
          attrs: { kind: "tip" },
          content: [
            { type: "paragraph", content: [{ type: "text", marks: [{ type: "bold" }], text: "Tip" }] },
            { type: "paragraph", content: [{ type: "text", text: "Write your key insight here..." }] },
          ],
        })
        .run(),
  },
  {
    id: "callout-note",
    label: "Callout (Note / Info)",
    desc: "Context or informational note box",
    group: "Basic",
    keywords: ["note", "info", "callout"],
    icon: Lightbulb,
    run: (e) =>
      e
        .chain()
        .focus()
        .insertContent({
          type: "callout",
          attrs: { kind: "info" },
          content: [
            { type: "paragraph", content: [{ type: "text", marks: [{ type: "bold" }], text: "Note" }] },
            { type: "paragraph", content: [{ type: "text", text: "Important context..." }] },
          ],
        })
        .run(),
  },
  {
    id: "callout-warning",
    label: "Callout (Warning)",
    desc: "Caution or edge-case warning box",
    group: "Basic",
    keywords: ["warning", "caution", "alert", "danger", "callout"],
    icon: Lightbulb,
    run: (e) =>
      e
        .chain()
        .focus()
        .insertContent({
          type: "callout",
          attrs: { kind: "warning" },
          content: [
            { type: "paragraph", content: [{ type: "text", marks: [{ type: "bold" }], text: "Warning" }] },
            { type: "paragraph", content: [{ type: "text", text: "Watch out for..." }] },
          ],
        })
        .run(),
  },
  {
    id: "quote",
    label: "Quote",
    desc: "Capture a quotation",
    group: "Basic",
    keywords: ["quote", "blockquote", ">"],
    icon: Quote,
    run: (e) => e.chain().focus().toggleBlockquote().run(),
  },
  {
    id: "divider",
    label: "Divider",
    desc: "Visual horizontal separator",
    group: "Basic",
    keywords: ["divider", "hr", "line", "---"],
    icon: Minus,
    run: (e) => e.chain().focus().setHorizontalRule().run(),
  },
  {
    id: "code",
    label: "Code Block",
    desc: "Monospace code snippet",
    group: "Structured",
    keywords: ["code", "snippet", "```"],
    icon: Code2,
    run: (e) => e.chain().focus().toggleCodeBlock().run(),
  },
  {
    id: "table",
    label: "Table",
    desc: "Insert 3×3 editable table",
    group: "Structured",
    keywords: ["table", "grid", "database"],
    icon: Table,
    run: (e) => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
  },
  {
    id: "date",
    label: "Today's Date",
    desc: "Insert ISO date stamp",
    group: "Structured",
    keywords: ["date", "today", "time"],
    icon: Calendar,
    run: (e) => e.chain().focus().insertContent(formatLocalDate()).run(),
  },
  {
    id: "tomorrow",
    label: "Tomorrow's Date",
    desc: "Insert tomorrow's ISO date",
    group: "Structured",
    keywords: ["tomorrow", "date"],
    icon: Calendar,
    run: (e) =>
      e
        .chain()
        .focus()
        .insertContent(addDaysToDateStr(formatLocalDate(), 1))
        .run(),
  },
  {
    id: "timestamp",
    label: "Current Timestamp",
    desc: "Insert local date & time",
    group: "Structured",
    keywords: ["now", "time", "timestamp"],
    icon: Calendar,
    run: (e) => e.chain().focus().insertContent(new Date().toLocaleString()).run(),
  },
  {
    id: "schedule-tomorrow",
    label: "Schedule for Tomorrow",
    desc: "Stamp 📅 tomorrow's pickup date onto a task",
    group: "Structured",
    keywords: ["schedule", "tomorrow", "due", "remind", "pickup", "date"],
    icon: Calendar,
    run: (e) => {
      const tomorrow = addDaysToDateStr(formatLocalDate(), 1);
      e.chain().focus().insertContent(` 📅${tomorrow} `).run();
    },
  },
  {
    id: "schedule-3d",
    label: "Schedule in 3 Days",
    desc: "Stamp 📅 +3d pickup date onto a task",
    group: "Structured",
    keywords: ["schedule", "3d", "later", "due", "pickup"],
    icon: Calendar,
    run: (e) => {
      const target = addDaysToDateStr(formatLocalDate(), 3);
      e.chain().focus().insertContent(` 📅${target} `).run();
    },
  },
  {
    id: "wikilink",
    label: "Link to Note",
    desc: "Insert [[Wikilink]] to vault note",
    group: "Knowledge",
    keywords: ["link", "wikilink", "note", "[["],
    icon: Link2,
    run: (e, onOpenWikilink) => {
      e.chain().focus().insertContent("[[").run();
      onOpenWikilink();
    },
  },
  {
    id: "upload-image",
    label: "Image",
    desc: "Upload & embed an image from disk",
    group: "Media",
    keywords: ["image", "img", "photo", "picture", "png", "jpg", "upload"],
    icon: FileImage,
    run: (_e, _w, onUploadMedia) => onUploadMedia?.("image"),
  },
  {
    id: "upload-pdf",
    label: "PDF Document",
    desc: "Attach & preview a PDF document",
    group: "Media",
    keywords: ["pdf", "document", "doc", "upload"],
    icon: FileText,
    run: (_e, _w, onUploadMedia) => onUploadMedia?.("pdf"),
  },
  {
    id: "upload-audio",
    label: "Audio / Video",
    desc: "Attach an audio memo or video recording",
    group: "Media",
    keywords: ["audio", "video", "voice", "mp3", "mp4", "media", "upload"],
    icon: FileAudio,
    run: (_e, _w, onUploadMedia) => onUploadMedia?.("audio"),
  },
  {
    id: "upload-file",
    label: "File Attachment",
    desc: "Upload any file into workspace Assets/",
    group: "Media",
    keywords: ["file", "attach", "attachment", "upload", "zip", "csv"],
    icon: Paperclip,
    run: (_e, _w, onUploadMedia) => onUploadMedia?.("all"),
  },
];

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
                      <div style={{ fontWeight: 500, fontSize: "var(--text-secondary)", color: "var(--text-primary)" }}>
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
