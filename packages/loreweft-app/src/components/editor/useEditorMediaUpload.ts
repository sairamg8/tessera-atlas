import { useCallback, useRef, useState, type MutableRefObject } from "react";
import type { Editor } from "@tiptap/react";
import { getAttachmentKind } from "../../lib/assetResolver";
import { isAndroidTauriRuntime, isDesktopRuntime } from "../../lib/nativeVault";
import type { VaultAttachment, VaultNote } from "../../types/vault";
import type { MediaUploadKind } from "./SlashMenu";

interface UseEditorMediaUploadArgs {
  editor: Editor | null;
  isLocalDisk: boolean;
  activeNoteRef: MutableRefObject<VaultNote | null>;
  notesRef: MutableRefObject<VaultNote[]>;
  updateNote: (noteId: string, patch: Partial<VaultNote>) => void;
  uploadAttachmentFile: (file: File) => Promise<VaultAttachment>;
  importDesktopAttachments: (kind: MediaUploadKind) => Promise<VaultAttachment[]>;
}

export function useEditorMediaUpload({
  editor,
  isLocalDisk,
  activeNoteRef,
  notesRef,
  updateNote,
  uploadAttachmentFile,
  importDesktopAttachments,
}: UseEditorMediaUploadArgs) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadAccept, setUploadAccept] = useState<string>("*/*");

  const insertAttachmentsIntoTargetOrEditor = useCallback(
    (
      targetNoteId: string | undefined,
      nodesToInsert: Array<{ type: string; attrs: Record<string, unknown> }>,
      insertPos?: number
    ) => {
      if (!editor || nodesToInsert.length === 0) return;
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
    [editor, activeNoteRef, notesRef, updateNote]
  );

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
      insertAttachmentsIntoTargetOrEditor(targetNoteId, nodesToInsert, insertPos);
    },
    [editor, activeNoteRef, uploadAttachmentFile, insertAttachmentsIntoTargetOrEditor]
  );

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
        insertAttachmentsIntoTargetOrEditor(targetNoteId, nodesToInsert);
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
    [editor, activeNoteRef, importDesktopAttachments, isLocalDisk, insertAttachmentsIntoTargetOrEditor]
  );

  return {
    fileInputRef,
    uploadAccept,
    uploadAndInsertFiles,
    triggerMediaUpload,
  };
}
