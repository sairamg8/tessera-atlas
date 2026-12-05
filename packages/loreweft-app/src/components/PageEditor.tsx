import { useCallback, useEffect, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import { DOMParser as PmDOMParser } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import Underline from "@tiptap/extension-underline";
import Highlight from "@tiptap/extension-highlight";
import { Table } from "@tiptap/extension-table";
import TableRow from "@tiptap/extension-table-row";
import TableCell from "@tiptap/extension-table-cell";
import TableHeader from "@tiptap/extension-table-header";
import Link from "@tiptap/extension-link";
import {
  ArrowDown,
  ArrowUp,
  Calendar,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Copy,
  GripVertical,
  Heading2,
  Link2,
  Paperclip,
  Plus,
  Redo2,
  Search,
  Star,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { getAttachmentKind } from "../lib/assetResolver";
import { addDaysToDateStr, formatLocalDate } from "../lib/dailyTasks";
import { editorJsonToMarkdown, markdownToEditorHtml } from "../lib/editorMarkdown";
import { isAndroidTauriRuntime, isDesktopRuntime, triggerAndroidHaptic } from "../lib/nativeVault";
import { useVaultStore } from "../store/useVaultStore";
import type { NoteStatus } from "../types/vault";
import { BubbleToolbar } from "./editor/BubbleToolbar";
import { Callout, type CalloutKind } from "./editor/CalloutExtension";
import { MediaAttachment } from "./editor/MediaAttachmentExtension";
import { SlashMenu, type MediaUploadKind } from "./editor/SlashMenu";
import { TaskBadgeDecorator } from "./editor/TaskBadgeExtension";
import { WikilinkDecorator } from "./editor/WikilinkExtension";
import { WikilinkMenu } from "./editor/WikilinkMenu";

const DOC_ICONS = ["📝", "🧭", "⚡", "🧠", "📐", "📌", "📚", "🚀", "🔬", "🎨"];
const CALLOUT_KINDS: CalloutKind[] = ["tip", "note", "info", "warning", "danger"];

export function PageEditor() {
  const {
    notes,
    folders,
    activeNoteId,
    workspaces,
    activeWorkspaceId,
    updateNote,
    renameNoteAndLinks,
    deleteNote,
    toggleFavoriteNote,
    setActiveNote,
    createNote,
    uploadAttachmentFile,
    importDesktopAttachments,
  } = useVaultStore();
  const note =
    notes.find((n) => n.id === activeNoteId && !n.trashedAt) ??
    notes.find((n) => !n.trashedAt) ??
    null;
  const activeWs = workspaces.find((w) => w.id === activeWorkspaceId);
  const isLocalDisk = activeWs?.storageKind === "local-folder";

  // Always-fresh refs to eliminate stale closure bugs inside useEditor callbacks (P0 #1)
  const activeNoteRef = useRef(note);
  activeNoteRef.current = note;
  const notesRef = useRef(notes);
  notesRef.current = notes;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const popupInteractingRef = useRef(false);
  const blurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const uploadHandlerRef = useRef<(files: File[], pos?: number) => Promise<void>>(async () => {});
  const [uploadAccept, setUploadAccept] = useState<string>("*/*");
  const [dragOverEditor, setDragOverEditor] = useState(false);

  const [propsExpanded, setPropsExpanded] = useState(false);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [newPropKey, setNewPropKey] = useState("");
  const [newPropVal, setNewPropVal] = useState("");
  const [titleDraft, setTitleDraft] = useState(note?.title ?? "");
  const [folderDraft, setFolderDraft] = useState(note?.folder ?? "Inbox");
  const [tagsDraft, setTagsDraft] = useState(note ? note.tags.join(", ") : "");
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [replaceQuery, setReplaceQuery] = useState("");
  const [, setEditorTick] = useState(0);
  const [slashState, setSlashState] = useState<{
    open: boolean;
    query: string;
    position: { top: number; left: number };
    range: { from: number; to: number } | null;
  }>({ open: false, query: "", position: { top: 0, left: 0 }, range: null });

  const [wikiState, setWikiState] = useState<{
    open: boolean;
    query: string;
    position: { top: number; left: number };
    range: { from: number; to: number } | null;
  }>({ open: false, query: "", position: { top: 0, left: 0 }, range: null });

  const [gutterTop, setGutterTop] = useState<number | null>(null);
  const [blockMenuOpen, setBlockMenuOpen] = useState(false);
  const hoveredBlockPos = useRef<number | null>(null);
  const editorWrapRef = useRef<HTMLDivElement>(null);
  const lastSyncedRef = useRef<{ id: string; body: string }>({
    id: note?.id ?? "",
    body: note?.body ?? "",
  });
  const suppressSyncRef = useRef(false);
  const wikiTouchRef = useRef<{ target: string; x: number; y: number } | null>(null);

  const navigateToWikilink = useCallback(
    (rawTarget: string) => {
      const clean = rawTarget.split("#")[0].trim();
      if (!clean) return;
      const existing = notesRef.current.find(
        (n) => !n.trashedAt && n.title.toLowerCase() === clean.toLowerCase()
      );
      if (existing) {
        setActiveNote(existing.id, true);
      } else {
        const targetFolder = activeNoteRef.current?.folder || "Inbox";
        createNote(targetFolder, clean, true);
      }
    },
    [setActiveNote, createNote]
  );

  const getWikilinkFromTarget = (target: EventTarget | null): string | null => {
    if (!target) return null;
    const node = target as Node;
    const el =
      node.nodeType === Node.TEXT_NODE
        ? node.parentElement
        : (node as HTMLElement | null);
    const linkEl = el?.closest?.("[data-wikilink-target]") as HTMLElement | null;
    return linkEl?.getAttribute("data-wikilink-target")?.trim() || null;
  };

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3, 4, 5, 6] },
      }),
      Placeholder.configure({
        placeholder: "Start writing here… Type '/' for commands or '[[' to link a note.",
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Underline,
      Highlight.configure({ multicolor: true }),
      Link.configure({ openOnClick: false }),
      Table.configure({ resizable: true }),
      TableRow,
      TableHeader,
      TableCell,
      Callout,
      MediaAttachment,
      TaskBadgeDecorator,
      WikilinkDecorator,
    ],
    content: note ? markdownToEditorHtml(note.body) : "",
    editorProps: {
      attributes: {
        class: "affine-prosemirror",
        spellcheck: "false",
      },
      handleDrop: (view, event) => {
        const files = event.dataTransfer?.files;
        if (!files || files.length === 0) return false;
        event.preventDefault();
        setDragOverEditor(false);
        const coords = view.posAtCoords({ left: event.clientX, top: event.clientY });
        void uploadHandlerRef.current(Array.from(files), coords?.pos);
        return true;
      },
      handlePaste: (_view, event) => {
        const items = event.clipboardData?.files;
        if (!items || items.length === 0) return false;
        event.preventDefault();
        const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
        const files = Array.from(items).map((f, idx) => {
          if (f.name && f.name !== "image.png" && f.name !== "blob") return f;
          const ext = f.type.split("/")[1]?.replace("jpeg", "jpg") || "png";
          return new File([f], `pasted-image-${stamp}${idx > 0 ? `-${idx}` : ""}.${ext}`, {
            type: f.type || "image/png",
          });
        });
        void uploadHandlerRef.current(files);
        return true;
      },
      handleDOMEvents: {
        mousedown: (_view, event) => {
          const target = getWikilinkFromTarget(event.target);
          if (!target) return false;
          // Prevent caret placement inside [[wikilink]] pill on click
          event.preventDefault();
          return true;
        },
        touchstart: (_view, event) => {
          const target = getWikilinkFromTarget(event.target);
          const touch = event.touches?.[0];
          if (target && touch) {
            wikiTouchRef.current = { target, x: touch.clientX, y: touch.clientY };
          } else {
            wikiTouchRef.current = null;
          }
          return false;
        },
        touchend: (view, event) => {
          const pending = wikiTouchRef.current;
          wikiTouchRef.current = null;
          if (!pending) return false;
          const touch = event.changedTouches?.[0];
          if (touch && Math.hypot(touch.clientX - pending.x, touch.clientY - pending.y) > 12) {
            return false;
          }
          event.preventDefault();
          event.stopPropagation();
          (view.dom as HTMLElement).blur();
          navigateToWikilink(pending.target);
          return true;
        },
      },
      handleClick: (_view, _pos, event) => {
        const rawTarget = event.target as HTMLElement | null;
        if (rawTarget?.matches?.('input[type="checkbox"]')) {
          triggerAndroidHaptic("tick");
        }
        const targetTitle = getWikilinkFromTarget(event.target);
        if (!targetTitle) return false;
        event.preventDefault();
        navigateToWikilink(targetTitle);
        return true;
      },
    },
    onSelectionUpdate: () => {
      setSlashState((s) => (s.open ? { ...s, open: false } : s));
      setWikiState((s) => (s.open ? { ...s, open: false } : s));
      setBlockMenuOpen(false);
      setEditorTick((t) => t + 1);
    },
    onBlur: () => {
      if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
      blurTimerRef.current = setTimeout(() => {
        blurTimerRef.current = null;
        if (popupInteractingRef.current) return;
        const activeInPopup = document.activeElement?.closest?.("[data-editor-popup='true']");
        if (activeInPopup) return;
        setSlashState((s) => (s.open ? { ...s, open: false } : s));
        setWikiState((s) => (s.open ? { ...s, open: false } : s));
        setBlockMenuOpen(false);
      }, 180);
    },
    onUpdate: ({ editor: ed }) => {
      const currentNote = activeNoteRef.current;
      if (suppressSyncRef.current || !currentNote) return;

      // 1. Detect /slash command and [[wikilink trigger (disabled inside codeBlock)
      const { from, empty } = ed.state.selection;
      if (empty && !ed.isActive("codeBlock")) {
        const $from = ed.state.selection.$from;
        const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc");

        const slashMatch = textBefore.match(/(?:^|\s)\/([a-zA-Z0-9_-]*)$/);
        if (slashMatch) {
          const query = slashMatch[1];
          const rangeFrom = from - query.length - 1;
          const coords = ed.view.coordsAtPos(from);
          setSlashState({
            open: true,
            query,
            position: { top: coords.bottom, left: coords.left },
            range: { from: rangeFrom, to: from },
          });
          setWikiState((s) => (s.open ? { ...s, open: false } : s));
        } else {
          setSlashState((s) => (s.open ? { ...s, open: false } : s));
        }

        const wikiMatch = textBefore.match(/\[\[([^\]\n]*)$/);
        if (wikiMatch) {
          const query = wikiMatch[1];
          const rangeFrom = from - query.length - 2;
          const coords = ed.view.coordsAtPos(from);
          setWikiState({
            open: true,
            query,
            position: { top: coords.bottom, left: coords.left },
            range: { from: rangeFrom, to: from },
          });
          setSlashState((s) => (s.open ? { ...s, open: false } : s));
        } else {
          setWikiState((s) => (s.open ? { ...s, open: false } : s));
        }
      } else {
        setSlashState((s) => (s.open ? { ...s, open: false } : s));
        setWikiState((s) => (s.open ? { ...s, open: false } : s));
      }

      // 2. Persist Markdown back to the ALWAYS-CURRENT active note
      const md = editorJsonToMarkdown(ed.getJSON());
      lastSyncedRef.current = { id: currentNote.id, body: md };
      if (md !== currentNote.body) {
        updateNote(currentNote.id, { body: md });
      }
    },
  });

  // Reset local editor chrome state when switching notes
  useEffect(() => {
    setTitleDraft(note?.title ?? "");
    setFolderDraft(note?.folder ?? "Inbox");
    setTagsDraft(note ? note.tags.join(", ") : "");
    setFindOpen(false);
    setFindQuery("");
    setReplaceQuery("");
    setPropsExpanded(false);
    setIconPickerOpen(false);
    setBlockMenuOpen(false);
    setNewPropKey("");
    setNewPropVal("");
  }, [note?.id]);

  // Keep local drafts synced on external metadata updates (e.g. folder rename or cloud pull)
  useEffect(() => {
    if (!note) return;
    setTitleDraft(note.title);
  }, [note?.title]);
  useEffect(() => {
    if (!note) return;
    setFolderDraft(note.folder);
  }, [note?.folder]);
  useEffect(() => {
    if (!note) return;
    setTagsDraft(note.tags.join(", "));
  }, [note?.tags.join(", ")]);

  // Sync editor content on note switch (clean Undo history reset!) OR external body update
  useEffect(() => {
    if (!editor || !note) return;
    const sameNote = lastSyncedRef.current.id === note.id;
    const sameBody = lastSyncedRef.current.body === note.body;
    if (!sameNote || !sameBody) {
      suppressSyncRef.current = true;
      const html = markdownToEditorHtml(note.body);
      const container = document.createElement("div");
      container.innerHTML = html;
      const parsedDoc = PmDOMParser.fromSchema(editor.schema).parse(container);
      if (!sameNote) {
        // Fresh EditorState isolates ProseMirror undo/redo history per note (prevents cross-note Ctrl+Z leak)
        const freshState = EditorState.create({
          schema: editor.schema,
          doc: parsedDoc,
          plugins: editor.state.plugins,
        });
        editor.view.updateState(freshState);
      } else {
        const tr = editor.state.tr
          .replaceWith(0, editor.state.doc.content.size, parsedDoc.content)
          .setMeta("addToHistory", false);
        editor.view.dispatch(tr);
      }
      suppressSyncRef.current = false;
      lastSyncedRef.current = { id: note.id, body: note.body };
      setSlashState((s) => ({ ...s, open: false }));
      setWikiState((s) => ({ ...s, open: false }));
      setBlockMenuOpen(false);
    }
  }, [editor, note?.id, note?.body]);

  // Android predictive back & Escape: close editor popovers / find bar before leaving the page
  useEffect(() => {
    const onBack = (e: Event) => {
      if (slashState.open) {
        setSlashState((s) => ({ ...s, open: false }));
        e.preventDefault();
        return;
      }
      if (wikiState.open) {
        setWikiState((s) => ({ ...s, open: false }));
        e.preventDefault();
        return;
      }
      if (iconPickerOpen) {
        setIconPickerOpen(false);
        e.preventDefault();
        return;
      }
      if (blockMenuOpen) {
        setBlockMenuOpen(false);
        e.preventDefault();
        return;
      }
      if (findOpen) {
        setFindOpen(false);
        e.preventDefault();
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (iconPickerOpen) setIconPickerOpen(false);
      if (blockMenuOpen) setBlockMenuOpen(false);
    };
    window.addEventListener("loreweft:back", onBack);
    window.addEventListener("keydown", onEsc);
    return () => {
      window.removeEventListener("loreweft:back", onBack);
      window.removeEventListener("keydown", onEsc);
    };
  }, [slashState.open, wikiState.open, iconPickerOpen, blockMenuOpen, findOpen]);

  // Upload one or more files and insert MediaAttachment blocks cleanly into TipTap
  const uploadAndInsertFiles = useCallback(
    async (files: File[], insertPos?: number) => {
      if (!editor || files.length === 0) return;
      const targetNoteId = activeNoteRef.current?.id;
      const nodesToInsert: Array<{ type: string; attrs: Record<string, unknown> }> = [];
      for (const file of files) {
        try {
          const att = await uploadAttachmentFile(file);
          nodesToInsert.push({
            type: "mediaAttachment",
            attrs: {
              src: att.relPath,
              alt: file.name || att.fileName,
              kind: getAttachmentKind(att.mimeType, att.relPath),
              width: 100,
            },
          });
        } catch {
          // Ignore individual upload errors
        }
      }
      if (nodesToInsert.length === 0) return;
      if (targetNoteId && activeNoteRef.current?.id !== targetNoteId) {
        const target = notesRef.current.find((n) => n.id === targetNoteId);
        if (target) {
          const mdLines = nodesToInsert.map((node) => {
            const src = String(node.attrs.src);
            const alt = String(node.attrs.alt || src.split("/").pop() || "file");
            return node.attrs.kind === "image" ? `![${alt}](${src})` : `[${alt}](${src})`;
          });
          updateNote(targetNoteId, {
            body: target.body ? `${target.body}\n\n${mdLines.join("\n")}` : mdLines.join("\n"),
          });
        }
        return;
      }
      const chain = editor.chain().focus();
      if (typeof insertPos === "number") {
        const clampedPos = Math.min(insertPos, editor.state.doc.content.size);
        chain.insertContentAt(clampedPos, nodesToInsert).run();
      } else {
        chain.insertContent(nodesToInsert).run();
      }
    },
    [editor, uploadAttachmentFile, updateNote]
  );

  uploadHandlerRef.current = uploadAndInsertFiles;

  const triggerMediaUpload = useCallback(
    async (kind: MediaUploadKind = "all") => {
      if (isDesktopRuntime() && !isAndroidTauriRuntime() && isLocalDisk) {
        const targetNoteId = activeNoteRef.current?.id;
        const imported = await importDesktopAttachments(kind);
        if (!editor || imported.length === 0) return;
        const nodesToInsert = imported.map((att) => ({
          type: "mediaAttachment",
          attrs: {
            src: att.relPath,
            alt: att.fileName,
            kind: getAttachmentKind(att.mimeType, att.relPath),
            width: 100,
          },
        }));
        if (targetNoteId && activeNoteRef.current?.id !== targetNoteId) {
          const target = notesRef.current.find((n) => n.id === targetNoteId);
          if (target) {
            const mdLines = nodesToInsert.map((node) => {
              const src = String(node.attrs.src);
              const alt = String(node.attrs.alt || src.split("/").pop() || "file");
              return node.attrs.kind === "image" ? `![${alt}](${src})` : `[${alt}](${src})`;
            });
            updateNote(targetNoteId, {
              body: target.body ? `${target.body}\n\n${mdLines.join("\n")}` : mdLines.join("\n"),
            });
          }
          return;
        }
        editor.chain().focus().insertContent(nodesToInsert).run();
        return;
      }

      const accept =
        kind === "image"
          ? "image/*"
          : kind === "pdf"
          ? "application/pdf,.pdf"
          : kind === "audio"
          ? "audio/*,video/*"
          : "*/*";
      setUploadAccept(accept);
      setTimeout(() => fileInputRef.current?.click(), 10);
    },
    [editor, importDesktopAttachments, isLocalDisk, updateNote]
  );

  // Track hovered top-level block for AFFiNE left gutter (+ / ⋮⋮)
  const handleMouseMove = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (!editor || !editorWrapRef.current || blockMenuOpen) return;
      const pmDom = editor.view.dom;
      const wrapRect = editorWrapRef.current.getBoundingClientRect();
      const children = Array.from(pmDom.children) as HTMLElement[];
      for (const child of children) {
        const rect = child.getBoundingClientRect();
        if (e.clientY >= rect.top - 4 && e.clientY <= rect.bottom + 4) {
          setGutterTop(rect.top - wrapRect.top + 3);
          try {
            hoveredBlockPos.current = editor.view.posAtDOM(child, 0);
          } catch {
            hoveredBlockPos.current = null;
          }
          return;
        }
      }
    },
    [editor, blockMenuOpen]
  );

  const getHoveredBlockBounds = () => {
    if (!editor) return null;
    const pos = hoveredBlockPos.current ?? editor.state.selection.from;
    const safePos = Math.max(0, Math.min(pos, editor.state.doc.content.size));
    const $pos = editor.state.doc.resolve(safePos);
    if ($pos.depth < 1) return null;
    return {
      from: $pos.before(1),
      to: $pos.after(1),
      index: $pos.index(0),
      node: $pos.node(1),
    };
  };

  const insertBlockAndSlash = () => {
    if (!editor) return;
    const bounds = getHoveredBlockBounds();
    const insertAt = bounds ? bounds.to : editor.state.doc.content.size;
    editor
      .chain()
      .focus()
      .insertContentAt(insertAt, { type: "paragraph", content: [{ type: "text", text: "/" }] })
      .setTextSelection(insertAt + 2)
      .run();
    setBlockMenuOpen(false);
  };

  const duplicateHoveredBlock = () => {
    if (!editor) return;
    const bounds = getHoveredBlockBounds();
    if (!bounds) return;
    editor.chain().focus().insertContentAt(bounds.to, bounds.node.toJSON()).run();
    setBlockMenuOpen(false);
  };

  const deleteHoveredBlock = () => {
    if (!editor) return;
    const bounds = getHoveredBlockBounds();
    if (!bounds) return;
    editor.chain().focus().deleteRange({ from: bounds.from, to: bounds.to }).run();
    setBlockMenuOpen(false);
  };

  const moveHoveredBlock = (direction: -1 | 1) => {
    if (!editor) return;
    const bounds = getHoveredBlockBounds();
    if (!bounds) return;
    const doc = editor.state.doc;
    const targetIndex = bounds.index + direction;
    if (targetIndex < 0 || targetIndex >= doc.childCount) return;

    const json = bounds.node.toJSON();
    const tr = editor.state.tr;
    if (direction === -1) {
      let prevStart = 0;
      for (let i = 0; i < targetIndex; i++) prevStart += doc.child(i).nodeSize;
      tr.delete(bounds.from, bounds.to);
      tr.insert(prevStart, editor.schema.nodeFromJSON(json));
    } else {
      const nextNode = doc.child(targetIndex);
      const insertPos = bounds.to + nextNode.nodeSize - bounds.node.nodeSize;
      tr.delete(bounds.from, bounds.to);
      tr.insert(insertPos, editor.schema.nodeFromJSON(json));
    }
    editor.view.dispatch(tr);
    setBlockMenuOpen(false);
  };

  const turnHoveredBlockInto = (type: "paragraph" | "h1" | "h2" | "todo" | "bullet" | "code") => {
    if (!editor) return;
    const bounds = getHoveredBlockBounds();
    if (!bounds || bounds.node.isAtom) {
      setBlockMenuOpen(false);
      return;
    }
    const targetPos = Math.min(bounds.from + 1, editor.state.doc.content.size);
    const chain = editor.chain().focus().setTextSelection(targetPos);
    if (type === "paragraph") chain.setParagraph().run();
    else if (type === "h1") chain.setHeading({ level: 1 }).run();
    else if (type === "h2") chain.setHeading({ level: 2 }).run();
    else if (type === "todo") chain.toggleTaskList().run();
    else if (type === "bullet") chain.toggleBulletList().run();
    else if (type === "code") chain.toggleCodeBlock().run();
    setBlockMenuOpen(false);
  };

  // In-page Find & Replace shortcut (Ctrl/Cmd+F)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setFindOpen(true);
        setTimeout(() => findInputRef.current?.focus(), 10);
      } else if (e.key === "Escape" && findOpen) {
        setFindOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [findOpen]);

  if (!note) {
    return (
      <div
        style={{
          flex: 1,
          display: "grid",
          placeItems: "center",
          padding: 24,
          textAlign: "center",
        }}
      >
        <div style={{ maxWidth: 360, display: "grid", gap: 12 }}>
          <div style={{ fontSize: "var(--text-headline)", fontWeight: 650, color: "var(--text-primary)" }}>
            No notes yet
          </div>
          <div style={{ fontSize: "var(--text-secondary)", color: "var(--text-secondary)", lineHeight: 1.5 }}>
            Create a new note to begin writing, or restore a deleted note from Trash in the sidebar.
          </div>
          <div style={{ display: "flex", justifyContent: "center" }}>
            <button
              className="icon-btn bordered active"
              style={{ padding: "0 16px", fontWeight: 600 }}
              onClick={() => createNote(folders.includes("Inbox") ? "Inbox" : folders[0] || "Inbox", "Untitled Note")}
            >
              <Plus size={16} /> Create New Note
            </button>
          </div>
        </div>
      </div>
    );
  }

  const findMatchCount =
    findQuery.trim().length > 0
      ? note.body.toLowerCase().split(findQuery.toLowerCase()).length - 1
      : 0;

  const handleReplaceAll = () => {
    const q = findQuery;
    if (!q) return;
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const nextBody = note.body.replace(new RegExp(escaped, "gi"), () => replaceQuery);
    updateNote(note.id, { body: nextBody });
  };

  const addCustomProperty = () => {
    const k = newPropKey.trim();
    if (!k) return;
    updateNote(note.id, {
      properties: { ...(note.properties ?? {}), [k]: newPropVal.trim() },
    });
    setNewPropKey("");
    setNewPropVal("");
  };

  const removeCustomProperty = (key: string) => {
    const next = { ...(note.properties ?? {}) };
    delete next[key];
    updateNote(note.id, { properties: next });
  };

  const inTable = editor?.isActive("table") ?? false;
  const inCallout = editor?.isActive("callout") ?? false;
  const activeCalloutKind = (editor?.getAttributes("callout").kind as CalloutKind | undefined) ?? "tip";

  return (
    <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
      <div className="page-scroll">
      {/* In-Page Find & Replace Bar (Ctrl/⌘F) */}
      {findOpen && (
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
            ref={findInputRef}
            autoFocus
            value={findQuery}
            onChange={(e) => setFindQuery(e.target.value)}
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
          <span className="lw-tabular" style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-micro)", color: "var(--text-muted)" }}>
            {findMatchCount} match{findMatchCount === 1 ? "" : "es"}
          </span>
          <input
            value={replaceQuery}
            onChange={(e) => setReplaceQuery(e.target.value)}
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
            className="icon-btn bordered"
            disabled={findMatchCount === 0}
            onClick={handleReplaceAll}
            style={{ height: 26, fontSize: "var(--text-meta)" }}
          >
            Replace All
          </button>
          <button className="icon-btn" onClick={() => setFindOpen(false)} title="Close (Esc)">
            <X size={14} />
          </button>
        </div>
      )}

      <article className="lore-prose">
        {/* Doc Icon + Controlled Title + Favorite Star */}
        <div style={{ display: "flex", alignItems: "center", gap: 10, position: "relative" }}>
          <button
            onClick={() => setIconPickerOpen((v) => !v)}
            title="Choose document icon"
            style={{
              fontSize: 28,
              lineHeight: 1,
              background: "none",
              border: "none",
              cursor: "pointer",
              padding: "2px 4px",
              borderRadius: 8,
            }}
          >
            {note.icon ?? "📝"}
          </button>
          {iconPickerOpen && (
            <div
              className="affine-floating-menu"
              style={{
                position: "absolute",
                top: 44,
                left: 0,
                display: "flex",
                flexWrap: "wrap",
                maxWidth: "calc(100vw - 32px)",
                gap: 4,
                padding: 6,
                zIndex: 55,
              }}
            >
              {DOC_ICONS.map((ic) => (
                <button
                  key={ic}
                  onClick={() => {
                    updateNote(note.id, { icon: ic });
                    setIconPickerOpen(false);
                  }}
                  style={{
                    fontSize: 18,
                    padding: "4px 6px",
                    border: "none",
                    background: "transparent",
                    borderRadius: 6,
                    cursor: "pointer",
                  }}
                >
                  {ic}
                </button>
              ))}
            </div>
          )}

          <input
            type="text"
            className="lore-title-input"
            value={titleDraft}
            placeholder="Untitled Note"
            onChange={(e) => {
              const val = e.target.value;
              setTitleDraft(val);
              updateNote(note.id, { title: val });
            }}
            onBlur={() => {
              renameNoteAndLinks(note.id, titleDraft);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                renameNoteAndLinks(note.id, titleDraft);
                editor?.chain().focus("start").run();
              }
            }}
          />

          <button
            className="icon-btn"
            onClick={() => toggleFavoriteNote(note.id)}
            title={note.favorite ? "Remove from Favorites" : "Pin to Favorites"}
            aria-label={note.favorite ? "Remove from Favorites" : "Pin to Favorites"}
            style={{ color: note.favorite ? "var(--status-warn)" : "var(--text-muted)", flexShrink: 0 }}
          >
            <Star size={18} fill={note.favorite ? "currentColor" : "none"} />
          </button>
        </div>

        {/* Collapsible Properties Strip + Quick Find trigger */}
        <div style={{ marginBottom: 18 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <button
              onClick={() => setPropsExpanded((v) => !v)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                padding: "3px 8px",
                borderRadius: 6,
                border: "none",
                background: "transparent",
                color: "var(--text-muted)",
                fontSize: "var(--text-meta)",
                cursor: "pointer",
              }}
            >
              {propsExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              <span>Properties</span>
              <span style={{ opacity: 0.7 }}>· {note.status}</span>
              <span style={{ color: "var(--link)" }}>{note.tags.map((t) => `#${t}`).join(" ")}</span>
            </button>
            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
              <button
                className="icon-btn"
                onClick={() => void triggerMediaUpload("all")}
                title="Attach Image, PDF, Audio, or File (or paste / drag-and-drop)"
                aria-label="Attach File"
                style={{ fontSize: "var(--text-meta)", color: "var(--text-muted)" }}
              >
                <Paperclip size={18} />
                <span className="only-desktop">Attach</span>
              </button>
              <button
                className="icon-btn"
                onClick={() => setFindOpen((v) => !v)}
                title="Find & Replace in Note (Ctrl/⌘F)"
                aria-label="Find in Note"
                style={{ fontSize: "var(--text-meta)", color: "var(--text-muted)" }}
              >
                <Search size={18} />
              </button>
            </div>
          </div>

          {propsExpanded && (
            <div className="properties-card" style={{ marginTop: 8, marginBottom: 4 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", color: "var(--text-muted)", fontSize: "var(--text-micro)" }}>
                <span style={{ fontFamily: "var(--font-mono)" }}>id: {note.id}</span>
                <button
                  className="icon-btn"
                  onClick={() => deleteNote(note.id)}
                  title="Move note to Trash"
                  aria-label="Move note to Trash"
                  style={{ color: "var(--status-warn)", padding: 4 }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
              <div className="prop-grid">
                <div className="prop-cell">
                  <span style={{ color: "var(--text-secondary)" }}>status</span>
                  <select
                    value={note.status}
                    onChange={(e) => updateNote(note.id, { status: e.target.value as NoteStatus })}
                    style={{ background: "transparent", border: "none", fontWeight: 600, cursor: "pointer", outline: "none" }}
                  >
                    <option value="backlog">backlog</option>
                    <option value="in-progress">in-progress</option>
                    <option value="done">done</option>
                  </select>
                </div>
                <div className="prop-cell">
                  <span style={{ color: "var(--text-secondary)" }}>folder</span>
                  <input
                    type="text"
                    value={folderDraft}
                    onChange={(e) => setFolderDraft(e.target.value)}
                    onBlur={() => {
                      const next = folderDraft.trim() || "Inbox";
                      updateNote(note.id, { folder: next });
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        const next = folderDraft.trim() || "Inbox";
                        updateNote(note.id, { folder: next });
                      }
                    }}
                    style={{ background: "transparent", border: "none", textAlign: "right", fontWeight: 500, width: 110, minWidth: 0, outline: "none" }}
                  />
                </div>
                <div className="prop-cell">
                  <span style={{ color: "var(--text-secondary)" }}>tags</span>
                  <input
                    type="text"
                    value={tagsDraft}
                    placeholder="tag1, tag2"
                    onChange={(e) => setTagsDraft(e.target.value)}
                    onBlur={() => {
                      updateNote(note.id, {
                        tags: tagsDraft
                          .split(",")
                          .map((t) => t.trim().replace(/^#/, ""))
                          .filter(Boolean),
                      });
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        updateNote(note.id, {
                          tags: tagsDraft
                            .split(",")
                            .map((t) => t.trim().replace(/^#/, ""))
                            .filter(Boolean),
                        });
                      }
                    }}
                    style={{ background: "transparent", border: "none", textAlign: "right", color: "var(--link)", fontWeight: 500, width: 130, minWidth: 0, outline: "none" }}
                  />
                </div>
                {Object.entries(note.properties ?? {}).map(([k, v]) => (
                  <div key={k} className="prop-cell">
                    <span style={{ color: "var(--text-secondary)" }}>{k}</span>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                      <input
                        type="text"
                        value={v}
                        onChange={(e) =>
                          updateNote(note.id, {
                            properties: { ...(note.properties ?? {}), [k]: e.target.value },
                          })
                        }
                        style={{ background: "transparent", border: "none", textAlign: "right", fontWeight: 500, width: 96, outline: "none" }}
                      />
                      <button
                        onClick={() => removeCustomProperty(k)}
                        style={{ background: "none", border: "none", color: "var(--text-muted)", cursor: "pointer", padding: 0 }}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  </div>
                ))}
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
                <input
                  value={newPropKey}
                  onChange={(e) => setNewPropKey(e.target.value)}
                  placeholder="Custom key (e.g. priority)"
                  style={{ flex: 1, minWidth: 110, padding: "4px 7px", borderRadius: 6, border: "1px solid var(--border-subtle)", background: "var(--bg-surface)", fontSize: "var(--text-meta)", outline: "none" }}
                />
                <input
                  value={newPropVal}
                  onChange={(e) => setNewPropVal(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && addCustomProperty()}
                  placeholder="Value (e.g. P0)"
                  style={{ flex: 1, minWidth: 100, padding: "4px 7px", borderRadius: 6, border: "1px solid var(--border-subtle)", background: "var(--bg-surface)", fontSize: "var(--text-meta)", outline: "none" }}
                />
                <button className="icon-btn bordered" onClick={addCustomProperty} style={{ fontSize: "var(--text-micro)" }}>
                  + Prop
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Contextual Table Row/Col Controls Bar (when cursor is inside a Table) */}
        {inTable && editor && (
          <div
            onMouseDown={(e) => e.preventDefault()}
            style={{
              display: "flex",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 4,
              padding: "6px 10px",
              marginBottom: 12,
              borderRadius: 9,
              background: "var(--bg-elevated)",
              border: "1px solid var(--border-subtle)",
              fontSize: "var(--text-meta)",
            }}
          >
            <span style={{ color: "var(--text-muted)", fontWeight: 600, marginRight: 4 }}>Table:</span>
            <button className="icon-btn bordered" style={{ height: 24, fontSize: "var(--text-micro)" }} onClick={() => editor.chain().focus().addRowAfter().run()}>
              + Row
            </button>
            <button className="icon-btn bordered" style={{ height: 24, fontSize: "var(--text-micro)" }} onClick={() => editor.chain().focus().deleteRow().run()}>
              - Row
            </button>
            <button className="icon-btn bordered" style={{ height: 24, fontSize: "var(--text-micro)" }} onClick={() => editor.chain().focus().addColumnAfter().run()}>
              + Col
            </button>
            <button className="icon-btn bordered" style={{ height: 24, fontSize: "var(--text-micro)" }} onClick={() => editor.chain().focus().deleteColumn().run()}>
              - Col
            </button>
            <button className="icon-btn bordered" style={{ height: 24, fontSize: "var(--text-micro)" }} onClick={() => editor.chain().focus().toggleHeaderRow().run()}>
              Header
            </button>
            <button
              className="icon-btn bordered"
              style={{ height: 24, fontSize: "var(--text-micro)", color: "var(--status-warn)" }}
              onClick={() => editor.chain().focus().deleteTable().run()}
            >
              Delete Table
            </button>
          </div>
        )}

        {/* Contextual Callout Kind Switcher (when cursor is inside a Callout) */}
        {inCallout && editor && (
          <div
            onMouseDown={(e) => e.preventDefault()}
            style={{
              display: "flex",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 5,
              padding: "5px 10px",
              marginBottom: 12,
              borderRadius: 9,
              background: "var(--bg-elevated)",
              border: "1px solid var(--border-subtle)",
              fontSize: "var(--text-meta)",
            }}
          >
            <span style={{ color: "var(--text-muted)", fontWeight: 600 }}>Callout Type:</span>
            {CALLOUT_KINDS.map((k) => (
              <button
                key={k}
                className={`icon-btn bordered ${activeCalloutKind === k ? "active" : ""}`}
                style={{ height: 24, fontSize: "var(--text-micro)", textTransform: "capitalize" }}
                onClick={() => editor.chain().focus().updateAttributes("callout", { kind: k }).run()}
              >
                {k}
              </button>
            ))}
          </div>
        )}

        {/* TipTap / ProseMirror AFFiNE-Style Rich Block Surface (expanded left hit zone for gutter) */}
        <div
          ref={editorWrapRef}
          className="affine-editor-wrap"
          onMouseMove={handleMouseMove}
          onMouseLeave={() => {
            if (!blockMenuOpen) setGutterTop(null);
          }}
          onDragOver={(e) => {
            if (e.dataTransfer?.types?.includes("Files")) {
              e.preventDefault();
              setDragOverEditor(true);
            }
          }}
          onDragLeave={() => setDragOverEditor(false)}
          style={
            dragOverEditor
              ? {
                  outline: "2px dashed var(--accent)",
                  outlineOffset: 8,
                  borderRadius: 12,
                }
              : undefined
          }
        >
          {/* Floating Left Gutter (+ and ⋮⋮ handle on hovered block) */}
          {gutterTop !== null && (
            <div
              className="affine-block-gutter"
              style={{ top: gutterTop }}
              onMouseDown={(e) => e.preventDefault()}
            >
              <button
                className="affine-gutter-btn"
                title="Insert block below (/)"
                onClick={insertBlockAndSlash}
              >
                <Plus size={14} />
              </button>
              <button
                className="affine-gutter-btn"
                title="Block actions (Move, Duplicate, Turn into, Delete)"
                onClick={() => setBlockMenuOpen((v) => !v)}
              >
                <GripVertical size={14} />
              </button>

              {blockMenuOpen && (
                <div
                  className="affine-floating-menu"
                  style={{
                    position: "absolute",
                    top: 26,
                    left: 0,
                    width: 196,
                    padding: 6,
                    zIndex: 70,
                  }}
                >
                  <button className="affine-menu-item" onClick={() => moveHoveredBlock(-1)}>
                    <ArrowUp size={13} /> <span style={{ fontSize: "var(--text-meta)" }}>Move Up</span>
                  </button>
                  <button className="affine-menu-item" onClick={() => moveHoveredBlock(1)}>
                    <ArrowDown size={13} /> <span style={{ fontSize: "var(--text-meta)" }}>Move Down</span>
                  </button>
                  <button className="affine-menu-item" onClick={duplicateHoveredBlock}>
                    <Copy size={13} /> <span style={{ fontSize: "var(--text-meta)" }}>Duplicate</span>
                  </button>
                  <div style={{ height: 1, background: "var(--border-subtle)", margin: "4px 0" }} />
                  <div style={{ padding: "2px 8px", fontSize: "var(--text-micro)", color: "var(--text-muted)", textTransform: "uppercase" }}>
                    Turn Into
                  </div>
                  <button className="affine-menu-item" onClick={() => turnHoveredBlockInto("paragraph")}>
                    <span style={{ fontSize: "var(--text-meta)" }}>Text</span>
                  </button>
                  <button className="affine-menu-item" onClick={() => turnHoveredBlockInto("h1")}>
                    <span style={{ fontSize: "var(--text-meta)" }}>Heading 1</span>
                  </button>
                  <button className="affine-menu-item" onClick={() => turnHoveredBlockInto("h2")}>
                    <span style={{ fontSize: "var(--text-meta)" }}>Heading 2</span>
                  </button>
                  <button className="affine-menu-item" onClick={() => turnHoveredBlockInto("todo")}>
                    <span style={{ fontSize: "var(--text-meta)" }}>To-do List</span>
                  </button>
                  <button className="affine-menu-item" onClick={() => turnHoveredBlockInto("bullet")}>
                    <span style={{ fontSize: "var(--text-meta)" }}>Bulleted List</span>
                  </button>
                  <button className="affine-menu-item" onClick={() => turnHoveredBlockInto("code")}>
                    <span style={{ fontSize: "var(--text-meta)" }}>Code Block</span>
                  </button>
                  <div style={{ height: 1, background: "var(--border-subtle)", margin: "4px 0" }} />
                  <button className="affine-menu-item" onClick={deleteHoveredBlock} style={{ color: "var(--status-warn)" }}>
                    <Trash2 size={13} /> <span style={{ fontSize: "var(--text-meta)" }}>Delete Block</span>
                  </button>
                </div>
              )}
            </div>
          )}

          <EditorContent editor={editor} />
        </div>
      </article>

      {/* Floating AFFiNE Selection Bubble Toolbar */}
      {editor && <BubbleToolbar editor={editor} />}

      {/* Hidden Web/Mobile File Input for Slash & Attach Uploads */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={uploadAccept}
        style={{ display: "none" }}
        onChange={(e) => {
          if (e.target.files?.length) {
            void uploadAndInsertFiles(Array.from(e.target.files));
            e.target.value = "";
          }
        }}
      />

      {/* Floating AFFiNE / Slash Command & [[ Wikilink Menus (touch-safe interaction guard) */}
      <div
        onPointerDownCapture={() => {
          popupInteractingRef.current = true;
        }}
        onPointerUpCapture={() => {
          setTimeout(() => {
            popupInteractingRef.current = false;
          }, 120);
        }}
        onTouchStartCapture={() => {
          popupInteractingRef.current = true;
        }}
        onTouchEndCapture={() => {
          setTimeout(() => {
            popupInteractingRef.current = false;
          }, 180);
        }}
      >
        {editor && (
          <SlashMenu
            editor={editor}
            open={slashState.open}
            query={slashState.query}
            position={slashState.position}
            slashRange={slashState.range}
            onClose={() => setSlashState((s) => ({ ...s, open: false }))}
            onUploadMedia={(kind) => void triggerMediaUpload(kind)}
            onOpenWikilink={() => {
              const pos = editor.state.selection.from;
              const coords = editor.view.coordsAtPos(pos);
              setWikiState({
                open: true,
                query: "",
                position: { top: coords.bottom, left: coords.left },
                range: { from: pos - 2, to: pos },
              });
            }}
          />
        )}

        {editor && (
          <WikilinkMenu
            editor={editor}
            open={wikiState.open}
            query={wikiState.query}
            position={wikiState.position}
            range={wikiState.range}
            onClose={() => setWikiState((s) => ({ ...s, open: false }))}
          />
        )}
      </div>
      </div>

      {/* Android / Mobile Uniform 48dp Formatting Toolbar (shown on <= 768px) */}
      {editor && (
        <div
          className="mobile-editor-bar"
          onMouseDown={(e) => e.preventDefault()}
          aria-label="Mobile Editor Actions"
        >
          <button
            className="mobile-editor-chip"
            onClick={() => {
              triggerAndroidHaptic("tick");
              insertBlockAndSlash();
            }}
            title="Slash commands"
            aria-label="Slash commands"
          >
            <Plus size={20} />
          </button>
          <button
            className="mobile-editor-chip"
            onClick={() => {
              triggerAndroidHaptic("tick");
              editor.chain().focus().toggleHeading({ level: 2 }).run();
            }}
            title="Heading 2"
            aria-label="Heading 2"
          >
            <Heading2 size={20} />
          </button>
          <button
            className="mobile-editor-chip"
            onClick={() => {
              triggerAndroidHaptic("tick");
              editor.chain().focus().toggleTaskList().run();
            }}
            title="To-do checkbox"
            aria-label="To-do checkbox"
          >
            <CheckSquare size={20} />
          </button>
          <button
            className="mobile-editor-chip"
            onClick={() => {
              triggerAndroidHaptic("tick");
              editor.chain().focus().insertContent("[[").run();
              const pos = editor.state.selection.from;
              const coords = editor.view.coordsAtPos(pos);
              setWikiState({
                open: true,
                query: "",
                position: { top: coords.bottom, left: coords.left },
                range: { from: pos - 2, to: pos },
              });
            }}
            title="Insert [[Wikilink]]"
            aria-label="Insert Wikilink"
          >
            <Link2 size={20} />
          </button>
          <button
            className="mobile-editor-chip"
            onClick={() => {
              triggerAndroidHaptic("tick");
              const tomorrow = addDaysToDateStr(formatLocalDate(), 1);
              editor.chain().focus().insertContent(` 📅${tomorrow} `).run();
            }}
            title="Schedule for tomorrow"
            aria-label="Schedule for tomorrow"
          >
            <Calendar size={20} />
          </button>
          <button
            className="mobile-editor-chip"
            onClick={() => {
              triggerAndroidHaptic("tick");
              void triggerMediaUpload("all");
            }}
            title="Attach image or file"
            aria-label="Attach image or file"
          >
            <Paperclip size={20} />
          </button>
          <button
            className="mobile-editor-chip"
            onClick={() => {
              triggerAndroidHaptic("tick");
              editor.chain().focus().undo().run();
            }}
            title="Undo"
            aria-label="Undo"
          >
            <Undo2 size={20} />
          </button>
          <button
            className="mobile-editor-chip"
            onClick={() => {
              triggerAndroidHaptic("tick");
              editor.chain().focus().redo().run();
            }}
            title="Redo"
            aria-label="Redo"
          >
            <Redo2 size={20} />
          </button>
        </div>
      )}
    </div>
  );
}
