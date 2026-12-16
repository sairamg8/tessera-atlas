import { useCallback, useEffect, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import { DOMParser as PmDOMParser } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import Highlight from "@tiptap/extension-highlight";
import { TextColorMark } from "./editor/blocks/TextColorMark";
import { CodeBlockWithBar } from "./editor/blocks/CodeBlockView";
import { CodeHighlight } from "./editor/blocks/codeHighlight";
import { useCodeLineNumbersClass } from "./editor/blocks/useCodeLineNumbersClass";
import { Details, DetailsContent, DetailsSummary } from "@tiptap/extension-details";
import { Table } from "@tiptap/extension-table";
import TableRow from "@tiptap/extension-table-row";
import TableCell from "@tiptap/extension-table-cell";
import TableHeader from "@tiptap/extension-table-header";
import { Plus } from "lucide-react";
import { registerLoreweftBackHandler } from "../lib/backStack";
import { editorJsonToMarkdown, markdownToEditorHtml } from "../lib/editorMarkdown";
import { triggerAndroidHaptic } from "../lib/nativeVault";
import { useLoreweftPaneActive } from "../lib/paneActiveContext";
import {
  hasOpenLoreweftOrAtlasOverlay,
  isForeignOrHiddenPaneTarget,
  isLoreweftFindShortcut,
} from "../lib/paneShortcutGuards";
import { normalizeFolderPath, useVaultStore } from "../store/useVaultStore";
import type { VaultNote } from "../types/vault";
import { BubbleToolbar } from "./editor/BubbleToolbar";
import { Callout, type CalloutKind } from "./editor/CalloutExtension";
import { BlockGutterMenu, EditorContextBars } from "./editor/EditorContextBars";
import { EditorFindBar } from "./editor/EditorFindBar";
import { EditorHeaderBar } from "./editor/EditorHeaderBar";
import { EditorPropertiesPanel } from "./editor/EditorPropertiesPanel";
import { serializeSliceToPlainText } from "./editor/clipboardSerializer";
import { MediaAttachment } from "./editor/MediaAttachmentExtension";
import { DatabaseBlock } from "./editor/database/DatabaseBlockExtension";
import { MobileEditorBar } from "./editor/MobileEditorBar";
import { SlashMenu } from "./editor/SlashMenu";
import { TaskBadgeDecorator } from "./editor/TaskBadgeExtension";
import { useBlockGutter } from "./editor/useBlockGutter";
import { useEditorMediaUpload } from "./editor/useEditorMediaUpload";
import { WikilinkDecorator } from "./editor/WikilinkExtension";
import { WikilinkMenu } from "./editor/WikilinkMenu";

export function PageEditor() {
  const isPaneActive = useLoreweftPaneActive();
  const {
    notes,
    folders,
    activeNoteId,
    workspaces,
    workspacesReady,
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
  const findInputRef = useRef<HTMLInputElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const popupInteractingRef = useRef(false);
  const blurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const uploadHandlerRef = useRef<(files: File[], pos?: number) => Promise<void>>(async () => {});
  const blockMenuCloseRef = useRef<() => void>(() => {});
  const [dragOverEditor, setDragOverEditor] = useState(false);

  const [propsExpanded, setPropsExpanded] = useState(false);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [newPropKey, setNewPropKey] = useState("");
  const [newPropVal, setNewPropVal] = useState("");
  const [titleDraft, setTitleDraft] = useState(note?.title ?? "");
  const [folderDraft, setFolderDraft] = useState(note?.folder ?? "Inbox");
  const [tagsDraft, setTagsDraft] = useState(note ? note.tags.join(", ") : "");
  const folderDraftRef = useRef(folderDraft);
  folderDraftRef.current = folderDraft;
  const tagsDraftRef = useRef(tagsDraft);
  tagsDraftRef.current = tagsDraft;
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

  const editorWrapRef = useRef<HTMLDivElement>(null);
  const lastSyncedRef = useRef<{ id: string; body: string }>({
    id: note?.id ?? "",
    body: note?.body ?? "",
  });
  const suppressSyncRef = useRef(false);
  const immediateNextUpdateRef = useRef(false);
  const prevNoteForDraftsRef = useRef<VaultNote | null>(null);
  if (prevNoteForDraftsRef.current && note && prevNoteForDraftsRef.current.id === note.id) {
    prevNoteForDraftsRef.current = note;
  }
  const pendingExternalBodyRef = useRef<{ id: string; body: string } | null>(null);
  const wikiTouchRef = useRef<{ target: string; x: number; y: number } | null>(null);

  const commitPendingPropertyDrafts = useCallback(
    (targetNote?: VaultNote | null) => {
      const cur = targetNote ?? activeNoteRef.current;
      if (!cur) return;
      const nextFolder = normalizeFolderPath(folderDraftRef.current) || "Inbox";
      const nextTags = tagsDraftRef.current
        .split(",")
        .map((t) => t.trim().replace(/^#/, ""))
        .filter(Boolean);
      const patch: { folder?: string; tags?: string[] } = {};
      if (nextFolder !== (cur.folder || "Inbox")) patch.folder = nextFolder;
      if (nextTags.join("\u0000") !== cur.tags.join("\u0000")) patch.tags = nextTags;
      if (patch.folder !== undefined || patch.tags !== undefined) {
        updateNote(cur.id, patch, { immediate: true });
      }
    },
    [updateNote]
  );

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
        link: { openOnClick: false },
        codeBlock: false,
      }),
      CodeBlockWithBar,
      CodeHighlight,
      Placeholder.configure({
        placeholder: "Start writing here… Type '/' for commands or '[[' to link a note.",
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Highlight.configure({ multicolor: true }),
      TextColorMark,
      Details.configure({ persist: true, HTMLAttributes: { class: "lw-details" } }),
      DetailsSummary,
      DetailsContent,
      Table.configure({ resizable: true }),
      TableRow,
      TableHeader,
      TableCell,
      Callout,
      MediaAttachment,
      DatabaseBlock,
      TaskBadgeDecorator,
      WikilinkDecorator,
    ],
    content: note ? markdownToEditorHtml(note.body) : "",
    editorProps: {
      attributes: {
        class: "affine-prosemirror",
        spellcheck: "false",
      },
      clipboardTextSerializer: (slice) => serializeSliceToPlainText(slice),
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
        change: (_view, event) => {
          const target = event.target as HTMLElement | null;
          if (target?.matches?.('input[type="checkbox"]')) {
            immediateNextUpdateRef.current = true;
          }
          return false;
        },
      },
      handleClick: (_view, _pos, event) => {
        const rawTarget = event.target as HTMLElement | null;
        if (rawTarget?.matches?.('input[type="checkbox"]')) {
          immediateNextUpdateRef.current = true;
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
      blockMenuCloseRef.current();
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
        blockMenuCloseRef.current();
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
      const immediate = immediateNextUpdateRef.current;
      immediateNextUpdateRef.current = false;
      lastSyncedRef.current = { id: currentNote.id, body: md };
      if (md !== currentNote.body) {
        updateNote(currentNote.id, { body: md }, immediate ? { immediate: true } : undefined);
      }
    },
  });
  useCodeLineNumbersClass(editor);

  const {
    fileInputRef,
    uploadAccept,
    uploadAndInsertFiles,
    triggerMediaUpload,
  } = useEditorMediaUpload({
    editor,
    isLocalDisk,
    activeNoteRef,
    notesRef,
    updateNote,
    uploadAttachmentFile,
    importDesktopAttachments,
  });
  uploadHandlerRef.current = uploadAndInsertFiles;

  const {
    gutterTop,
    setGutterTop,
    blockMenuOpen,
    setBlockMenuOpen,
    handleMouseMove,
    insertBlockAndSlash,
    duplicateHoveredBlock,
    deleteHoveredBlock,
    moveHoveredBlock,
    turnHoveredBlockInto,
  } = useBlockGutter(editor, editorWrapRef);
  blockMenuCloseRef.current = () => setBlockMenuOpen(false);

  useEffect(() => {
    const prev = prevNoteForDraftsRef.current;
    if (prev && prev.id !== note?.id) {
      commitPendingPropertyDrafts(prev);
    }
    prevNoteForDraftsRef.current = note;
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
  }, [note?.id, setBlockMenuOpen, commitPendingPropertyDrafts]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onFlush = () => commitPendingPropertyDrafts();
    const onHidden = () => {
      if (document.visibilityState === "hidden") commitPendingPropertyDrafts();
    };
    const w = window as unknown as { __loreweftCommitPendingEdits?: () => void };
    w.__loreweftCommitPendingEdits = onFlush;
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", onFlush);
    window.addEventListener("beforeunload", onFlush);
    return () => {
      commitPendingPropertyDrafts();
      if (w.__loreweftCommitPendingEdits === onFlush) {
        delete w.__loreweftCommitPendingEdits;
      }
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", onFlush);
      window.removeEventListener("beforeunload", onFlush);
    };
  }, [commitPendingPropertyDrafts]);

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

  const applyExternalBody = useCallback(
    (noteId: string, body: string, isNoteSwitch: boolean) => {
      if (!editor || editor.isDestroyed) return;
      suppressSyncRef.current = true;
      try {
        const html = markdownToEditorHtml(body);
        const container = document.createElement("div");
        container.innerHTML = html;
        const parsedDoc = PmDOMParser.fromSchema(editor.schema).parse(container);
        if (isNoteSwitch) {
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
        lastSyncedRef.current = { id: noteId, body };
        setSlashState((s) => ({ ...s, open: false }));
        setWikiState((s) => ({ ...s, open: false }));
        setBlockMenuOpen(false);
      } finally {
        suppressSyncRef.current = false;
      }
    },
    [editor, setBlockMenuOpen]
  );

  useEffect(() => {
    if (!editor || editor.isDestroyed || !note) return;
    const sameNote = lastSyncedRef.current.id === note.id;
    const sameBody = lastSyncedRef.current.body === note.body;
    if (!sameNote) {
      pendingExternalBodyRef.current = null;
    }
    if (sameNote && !sameBody && editorJsonToMarkdown(editor.getJSON()) === note.body) {
      lastSyncedRef.current = { id: note.id, body: note.body };
      return;
    }
    if (!sameNote || !sameBody) {
      if (sameNote && editor.view.composing) {
        pendingExternalBodyRef.current = { id: note.id, body: note.body };
        return;
      }
      pendingExternalBodyRef.current = null;
      applyExternalBody(note.id, note.body, !sameNote);
    }
  }, [editor, note?.id, note?.body, applyExternalBody]);

  useEffect(() => {
    if (!editor) return;
    let attachedDom: HTMLElement | null = null;
    let rafId: number | null = null;
    const onCompositionEnd = () => {
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        if (editor.isDestroyed || editor.view.composing) return;
        const pending = pendingExternalBodyRef.current;
        const cur = activeNoteRef.current;
        if (!pending || !cur || pending.id !== cur.id) return;
        pendingExternalBodyRef.current = null;
        if (editorJsonToMarkdown(editor.getJSON()) !== pending.body) {
          applyExternalBody(pending.id, pending.body, false);
        }
      });
    };
    const detach = () => {
      if (attachedDom) {
        attachedDom.removeEventListener("compositionend", onCompositionEnd);
        attachedDom = null;
      }
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };
    const attach = () => {
      detach();
      if (editor.isDestroyed) return;
      try {
        attachedDom = editor.view.dom;
      } catch {
        attachedDom = null;
        return;
      }
      attachedDom.addEventListener("compositionend", onCompositionEnd);
    };
    attach();
    editor.on("mount", attach);
    editor.on("unmount", detach);
    return () => {
      editor.off("mount", attach);
      editor.off("unmount", detach);
      detach();
    };
  }, [editor, applyExternalBody]);

  useEffect(() => {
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
    const offPopoverBack = slashState.open || wikiState.open || iconPickerOpen || blockMenuOpen
      ? registerLoreweftBackHandler(() => {
          if (slashState.open) {
            setSlashState((s) => ({ ...s, open: false }));
            return true;
          }
          if (wikiState.open) {
            setWikiState((s) => ({ ...s, open: false }));
            return true;
          }
          if (iconPickerOpen) {
            setIconPickerOpen(false);
            return true;
          }
          if (blockMenuOpen) {
            setBlockMenuOpen(false);
            return true;
          }
          return false;
        }, 20)
      : undefined;
    const offFindBack = findOpen
      ? registerLoreweftBackHandler(() => {
          setFindOpen(false);
          return true;
        }, 10)
      : undefined;
    const offFlushBack = registerLoreweftBackHandler(() => {
      commitPendingPropertyDrafts();
      return false;
    }, 1);
    if (isPaneActive) {
      window.addEventListener("keydown", onEsc);
    }
    return () => {
      offPopoverBack?.();
      offFindBack?.();
      offFlushBack();
      if (isPaneActive) {
        window.removeEventListener("keydown", onEsc);
      }
    };
  }, [isPaneActive, slashState.open, wikiState.open, iconPickerOpen, blockMenuOpen, findOpen, setBlockMenuOpen, commitPendingPropertyDrafts]);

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

  if (!note && !workspacesReady) {
    return (
      <div style={{ flex: 1, display: "grid", placeItems: "center", padding: 24, color: "var(--text-secondary)" }}>
        Loading workspace…
      </div>
    );
  }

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
          <div style={{ fontSize: "var(--fs-secondary)", color: "var(--text-secondary)", lineHeight: 1.5 }}>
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
          <EditorHeaderBar
            note={note}
            titleInputRef={titleInputRef}
            titleDraft={titleDraft}
            iconPickerOpen={iconPickerOpen}
            onToggleIconPicker={() => setIconPickerOpen((v) => !v)}
            onSelectIcon={(ic) => {
              updateNote(note.id, { icon: ic });
              setIconPickerOpen(false);
            }}
            onTitleChange={(val) => {
              setTitleDraft(val);
              updateNote(note.id, { title: val });
            }}
            onCommitTitle={() => renameNoteAndLinks(note.id, titleDraft)}
            onTitleEnter={() => {
              renameNoteAndLinks(note.id, titleDraft);
              editor?.chain().focus("start").run();
            }}
            onTogglePin={() => togglePinNote(note.id)}
            onToggleFavorite={() => toggleFavoriteNote(note.id)}
            onToggleInspector={() => useVaultStore.getState().toggleInspector()}
          />

          <EditorPropertiesPanel
            note={note}
            expanded={propsExpanded}
            onToggleExpanded={() => {
              if (propsExpanded) commitPendingPropertyDrafts();
              setPropsExpanded((v) => !v);
            }}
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
                if (editor.isDestroyed) return;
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
