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
import { Pin, Plus, Star } from "lucide-react";
import { getAttachmentKind } from "../lib/assetResolver";
import { editorJsonToMarkdown, markdownToEditorHtml } from "../lib/editorMarkdown";
import { isAndroidTauriRuntime, isDesktopRuntime, triggerAndroidHaptic } from "../lib/nativeVault";
import { useLoreweftPaneActive } from "../lib/paneActiveContext";
import {
  hasOpenLoreweftOrAtlasOverlay,
  isForeignOrHiddenPaneTarget,
  isLoreweftFindShortcut,
} from "../lib/paneShortcutGuards";
import { useVaultStore } from "../store/useVaultStore";
import { BubbleToolbar } from "./editor/BubbleToolbar";
import { Callout, type CalloutKind } from "./editor/CalloutExtension";
import { BlockGutterMenu, EditorContextBars } from "./editor/EditorContextBars";
import { EditorFindBar } from "./editor/EditorFindBar";
import { EditorPropertiesPanel } from "./editor/EditorPropertiesPanel";
import { MediaAttachment } from "./editor/MediaAttachmentExtension";
import { MobileEditorBar } from "./editor/MobileEditorBar";
import { SlashMenu, type MediaUploadKind } from "./editor/SlashMenu";
import { TaskBadgeDecorator } from "./editor/TaskBadgeExtension";
import { WikilinkDecorator } from "./editor/WikilinkExtension";
import { WikilinkMenu } from "./editor/WikilinkMenu";

const DOC_ICONS = ["📝", "🧭", "⚡", "🧠", "📐", "📌", "📚", "🚀", "🔬", "🎨"];

export function PageEditor() {
  const isPaneActive = useLoreweftPaneActive();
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
    togglePinNote,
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

  const activeNoteRef = useRef(note);
  activeNoteRef.current = note;
  const notesRef = useRef(notes);
  notesRef.current = notes;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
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

      const md = editorJsonToMarkdown(ed.getJSON());
      lastSyncedRef.current = { id: currentNote.id, body: md };
      if (md !== currentNote.body) {
        updateNote(currentNote.id, { body: md });
      }
    },
  });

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
    if (note && !note.title.trim() && !note.body.trim()) {
      const raf = window.requestAnimationFrame(() => {
        titleInputRef.current?.focus();
      });
      return () => window.cancelAnimationFrame(raf);
    }
  }, [note?.id]);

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
      if (
        isForeignOrHiddenPaneTarget(
          e.target,
          document.activeElement,
          editorWrapRef.current,
          hasOpenLoreweftOrAtlasOverlay()
        )
      ) {
        return;
      }
      if (iconPickerOpen) setIconPickerOpen(false);
      if (blockMenuOpen) setBlockMenuOpen(false);
    };
    window.addEventListener("loreweft:back", onBack);
    if (isPaneActive) {
      window.addEventListener("keydown", onEsc);
    }
    return () => {
      window.removeEventListener("loreweft:back", onBack);
      if (isPaneActive) {
        window.removeEventListener("keydown", onEsc);
      }
    };
  }, [isPaneActive, slashState.open, wikiState.open, iconPickerOpen, blockMenuOpen, findOpen]);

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

  useEffect(() => {
    if (!isPaneActive) return;
    const onKey = (e: KeyboardEvent) => {
      const hasModalOverlay = hasOpenLoreweftOrAtlasOverlay();
      if (
        isLoreweftFindShortcut(
          isPaneActive,
          e,
          e.target,
          document.activeElement,
          editorWrapRef.current,
          hasModalOverlay
        )
      ) {
        e.preventDefault();
        setFindOpen(true);
        setTimeout(() => findInputRef.current?.focus(), 10);
      } else if (
        e.key === "Escape" &&
        findOpen &&
        !isForeignOrHiddenPaneTarget(e.target, document.activeElement, editorWrapRef.current, hasModalOverlay)
      ) {
        setFindOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isPaneActive, findOpen]);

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
              type="button"
              className="icon-btn bordered active"
              style={{ padding: "0 16px", fontWeight: 600 }}
              onClick={() => createNote(folders.includes("Inbox") ? "Inbox" : folders[0] || "Inbox", "")}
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
        {findOpen && (
          <EditorFindBar
            inputRef={findInputRef}
            findQuery={findQuery}
            replaceQuery={replaceQuery}
            matchCount={findMatchCount}
            onChangeFind={setFindQuery}
            onChangeReplace={setReplaceQuery}
            onReplaceAll={handleReplaceAll}
            onClose={() => setFindOpen(false)}
          />
        )}

        <article className="lore-prose">
          {/* Doc Icon + Controlled Title + Pin + Favorite */}
          <div style={{ display: "flex", alignItems: "center", gap: 8, position: "relative" }}>
            <button
              type="button"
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
                    type="button"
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
              ref={titleInputRef}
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
              type="button"
              className="icon-btn"
              onClick={() => togglePinNote(note.id)}
              title={note.pinned ? "Unpin from Vault" : "Pin to Vault"}
              aria-label={note.pinned ? "Unpin from Vault" : "Pin to Vault"}
              style={{ color: note.pinned ? "var(--accent)" : "var(--text-muted)", flexShrink: 0 }}
            >
              <Pin size={17} />
            </button>

            <button
              type="button"
              className="icon-btn"
              onClick={() => toggleFavoriteNote(note.id)}
              title={note.favorite ? "Remove from Favorites" : "Add to Favorites"}
              aria-label={note.favorite ? "Remove from Favorites" : "Add to Favorites"}
              style={{ color: note.favorite ? "var(--status-warn)" : "var(--text-muted)", flexShrink: 0 }}
            >
              <Star size={18} fill={note.favorite ? "currentColor" : "none"} />
            </button>
          </div>

          <EditorPropertiesPanel
            note={note}
            expanded={propsExpanded}
            onToggleExpanded={() => setPropsExpanded((v) => !v)}
            folderDraft={folderDraft}
            setFolderDraft={setFolderDraft}
            tagsDraft={tagsDraft}
            setTagsDraft={setTagsDraft}
            newPropKey={newPropKey}
            setNewPropKey={setNewPropKey}
            newPropVal={newPropVal}
            setNewPropVal={setNewPropVal}
            onUpdateNote={updateNote}
            onDeleteNote={deleteNote}
            onAddCustomProperty={addCustomProperty}
            onRemoveCustomProperty={removeCustomProperty}
            onAttachClick={() => void triggerMediaUpload("all")}
            onToggleFind={() => setFindOpen((v) => !v)}
          />

          {editor && (
            <EditorContextBars
              editor={editor}
              inTable={inTable}
              inCallout={inCallout}
              activeCalloutKind={activeCalloutKind}
            />
          )}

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
            {gutterTop !== null && (
              <BlockGutterMenu
                gutterTop={gutterTop}
                blockMenuOpen={blockMenuOpen}
                onToggleMenu={() => setBlockMenuOpen((v) => !v)}
                onInsertBlockAndSlash={insertBlockAndSlash}
                onMoveBlock={moveHoveredBlock}
                onDuplicateBlock={duplicateHoveredBlock}
                onTurnBlockInto={turnHoveredBlockInto}
                onDeleteBlock={deleteHoveredBlock}
              />
            )}

            <EditorContent editor={editor} />
          </div>
        </article>

        {editor && <BubbleToolbar editor={editor} />}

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

      {editor && (
        <MobileEditorBar
          editor={editor}
          onSlashInsert={insertBlockAndSlash}
          onOpenWikilinkMenu={(pos, coords) =>
            setWikiState({
              open: true,
              query: "",
              position: coords,
              range: { from: pos - 2, to: pos },
            })
          }
          onAttachClick={() => void triggerMediaUpload("all")}
        />
      )}
    </div>
  );
}
