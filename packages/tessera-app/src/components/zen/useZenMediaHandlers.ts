import { useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { Attachment, MediaSettings, TesseraItem } from "@tessera/core";
import { createLocalId } from "../../services/createLocalId";
import { idbSaveBlob } from "../../services/idbStore";
import {
  canCaptureNativeMedia,
  captureNativeMedia,
  deleteAndroidMediaFile,
  isAndroidNative,
  normalizeMediaSettings,
  pickNativeFiles,
  saveNativeMediaFile,
} from "../../services/storage";

async function hashDataUrlSha256(dataUrl: string): Promise<string | null> {
  if (typeof crypto === "undefined" || !crypto.subtle) return null;
  try {
    const bytes = new TextEncoder().encode(dataUrl);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return null;
  }
}

interface UseZenMediaHandlersArgs {
  allItems: TesseraItem[];
  mediaSettings?: MediaSettings;
  draftRef: MutableRefObject<TesseraItem | null>;
  isOpenRef: MutableRefObject<boolean>;
  baseItemRef: MutableRefObject<TesseraItem | null>;
  setDraft: Dispatch<SetStateAction<TesseraItem | null>>;
  setDirty: Dispatch<SetStateAction<boolean>>;
}

export function useZenMediaHandlers({
  allItems,
  mediaSettings,
  draftRef,
  isOpenRef,
  baseItemRef,
  setDraft,
  setDirty,
}: UseZenMediaHandlersArgs) {
  const sessionCapturedPathsRef = useRef<Set<string>>(new Set());
  const allItemsRef = useRef(allItems);
  allItemsRef.current = allItems;
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [mediaBusy, setMediaBusy] = useState(false);
  const activeMediaSettings = normalizeMediaSettings(mediaSettings);

  const cleanupUnreferencedLocalPaths = (
    paths: Iterable<string>,
    options?: { excludeItemId?: string; keepPaths?: Set<string> }
  ) => {
    if (!isAndroidNative()) return;
    const seen = new Set<string>();
    const excludeId = options?.excludeItemId;
    const keepPaths = options?.keepPaths;
    for (const localPath of paths) {
      if (!localPath || seen.has(localPath) || keepPaths?.has(localPath)) continue;
      seen.add(localPath);
      const stillReferenced = allItemsRef.current.some(
        (other) =>
          other.id !== excludeId &&
          !other.deletedAt &&
          Boolean(other.attachments?.some((att) => att.localPath === localPath))
      );
      if (!stillReferenced) {
        void deleteAndroidMediaFile(localPath);
      }
    }
  };

  const cleanupAbortedSessionMedia = () => {
    if (sessionCapturedPathsRef.current.size === 0) return;
    const basePaths = new Set(
      (baseItemRef.current?.attachments ?? [])
        .map((att) => att.localPath)
        .filter((p): p is string => Boolean(p))
    );
    const stale = Array.from(sessionCapturedPathsRef.current).filter((p) => !basePaths.has(p));
    sessionCapturedPathsRef.current.clear();
    if (stale.length > 0) {
      cleanupUnreferencedLocalPaths(stale, { keepPaths: basePaths });
    }
  };

  const handleFilesSelected = (
    files: FileList | null,
    source: "file" | "photo" | "video" = "file"
  ) => {
    const activeDraft = draftRef.current;
    if (!activeDraft || !files || !files.length) return;
    const MAX_PREVIEW_BYTES = 1_500_000;
    const MAX_IDB_BLOB_BYTES = 25_000_000;
    const targetDraftId = activeDraft.id;
    const fileArr = Array.from(files);
    let tooLargeCount = 0;
    const readOne = (file: File) =>
      new Promise<Attachment | null>((resolve) => {
        const metadata = {
          id: createLocalId("att"),
          name: file.name,
          size: file.size,
          type: file.type,
          source,
        };
        if (file.size > MAX_IDB_BLOB_BYTES) {
          // B-31: do not create a phantom metadata-only attachment whose bytes are stored nowhere.
          tooLargeCount += 1;
          resolve(null);
          return;
        }
        const reader = new FileReader();
        reader.onload = async () => {
          const dataUrl = String(reader.result || "") || null;
          if (!dataUrl) {
            resolve({ ...metadata, dataUrl: null });
            return;
          }
          const blobHash = await hashDataUrlSha256(dataUrl);
          if (blobHash) {
            await idbSaveBlob(blobHash, dataUrl);
          }
          let localPath: string | null = null;
          if (isAndroidNative() && activeMediaSettings.useDedicatedStorage) {
            const fallbackName =
              file.name ||
              `${source}_${Date.now()}.${file.type.startsWith("video/") ? "mp4" : "jpg"}`;
            localPath = await saveNativeMediaFile(
              activeMediaSettings.storageFolderName,
              fallbackName,
              dataUrl,
              activeMediaSettings.hideFromGallery
            );
            if (localPath) {
              sessionCapturedPathsRef.current.add(localPath);
            }
          }
          resolve({
            ...metadata,
            dataUrl: file.size <= MAX_PREVIEW_BYTES ? dataUrl : null,
            ...(localPath ? { localPath } : {}),
            ...(blobHash ? { blobHash } : {})
          });
        };
        reader.onerror = () => resolve(null);
        reader.onabort = () => resolve(null);
        try {
          reader.readAsDataURL(file);
        } catch {
          resolve(null);
        }
      });
    void Promise.all(fileArr.map(readOne)).then((results) => {
      if (!isOpenRef.current || draftRef.current?.id !== targetDraftId) return;
      const added = results.filter((att): att is Attachment => att !== null);
      const stubCount = added.filter((att) => !att.dataUrl && !att.localPath && !att.blobHash).length;
      const failedCount = fileArr.length - added.length;
      if (added.length) {
        setDraft((current) =>
          current && current.id === targetDraftId
            ? { ...current, attachments: [...(current.attachments ?? []), ...added] }
            : current
        );
        setDirty(true);
      }
      if (tooLargeCount > 0) {
        setAttachmentError(
          `${tooLargeCount} file${tooLargeCount === 1 ? " is" : "s are"} larger than ${Math.round(MAX_IDB_BLOB_BYTES / 1_000_000)} MB and could not be attached.`
        );
      } else if (failedCount > 0) {
        setAttachmentError(`${failedCount} attachment${failedCount === 1 ? "" : "s"} could not be read.`);
      } else if (stubCount > 0) {
        setAttachmentError(
          `${stubCount} file${stubCount === 1 ? "" : "s"} exceeded the 1.5 MB browser preview limit and ${stubCount === 1 ? "was" : "were"} added as metadata-only reference (file bytes not stored).`
        );
      } else {
        setAttachmentError(null);
      }
    });
  };

  const handleCaptureMedia = async (
    mode: "photo" | "video",
    webFallbackInput: HTMLInputElement | null
  ) => {
    const activeDraft = draftRef.current;
    if (!activeDraft) return;
    if (!isAndroidNative() || !activeMediaSettings.useDedicatedStorage || !canCaptureNativeMedia()) {
      webFallbackInput?.click();
      return;
    }
    const targetDraftId = activeDraft.id;
    setAttachmentError(null);
    setMediaBusy(true);
    try {
      const result = await captureNativeMedia(mode, activeMediaSettings);
      if (result.cancelled || !result.localPath) return;
      if (!isOpenRef.current || draftRef.current?.id !== targetDraftId) {
        cleanupUnreferencedLocalPaths([result.localPath]);
        return;
      }
      sessionCapturedPathsRef.current.add(result.localPath);
      const att: Attachment = {
        id: createLocalId("att"),
        name: result.name || (mode === "video" ? "video.mp4" : "photo.jpg"),
        size: typeof result.size === "number" ? result.size : 0,
        type: result.type || (mode === "video" ? "video/mp4" : "image/jpeg"),
        dataUrl: null,
        localPath: result.localPath,
        thumbnailDataUrl: result.thumbnailDataUrl ?? null,
        source: mode,
      };
      setDraft((current) =>
        current && current.id === targetDraftId
          ? { ...current, attachments: [...(current.attachments ?? []), att] }
          : current
      );
      setDirty(true);
    } catch (err) {
      setAttachmentError(err instanceof Error ? err.message : "Camera capture failed.");
    } finally {
      setMediaBusy(false);
    }
  };

  const handlePickFiles = async (webFallbackInput: HTMLInputElement | null) => {
    const activeDraft = draftRef.current;
    if (!activeDraft) return;
    if (!isAndroidNative() || !activeMediaSettings.useDedicatedStorage) {
      webFallbackInput?.click();
      return;
    }
    const targetDraftId = activeDraft.id;
    setAttachmentError(null);
    setMediaBusy(true);
    try {
      const res = await pickNativeFiles(activeMediaSettings);
      if (!res) {
        webFallbackInput?.click();
        return;
      }
      if (res.cancelled || !res.files?.length) return;
      if (!isOpenRef.current || draftRef.current?.id !== targetDraftId) {
        cleanupUnreferencedLocalPaths(
          res.files.map((f) => f.localPath).filter((p): p is string => Boolean(p))
        );
        return;
      }
      const added: Attachment[] = res.files.map((f) => {
        if (f.localPath) sessionCapturedPathsRef.current.add(f.localPath);
        return {
          id: createLocalId("att"),
          name: f.name,
          size: f.size,
          type: f.type,
          dataUrl: null,
          localPath: f.localPath,
          thumbnailDataUrl: f.thumbnailDataUrl ?? null,
          source: f.source ?? "file",
        };
      });
      if (added.length) {
        setDraft((current) =>
          current && current.id === targetDraftId
            ? { ...current, attachments: [...(current.attachments ?? []), ...added] }
            : current
        );
        setDirty(true);
      }
    } catch (err) {
      setAttachmentError(err instanceof Error ? err.message : "Unable to attach files.");
    } finally {
      setMediaBusy(false);
    }
  };

  const handleRemoveAttachment = (
    att: Attachment,
    allAttachments: Attachment[],
    patchDraft: (patch: Partial<TesseraItem>) => void
  ) => {
    patchDraft({ attachments: allAttachments.filter((a) => a.id !== att.id) });
    const localPath = att.localPath;
    if (!localPath || !sessionCapturedPathsRef.current.has(localPath)) return;
    const inBase = Boolean(baseItemRef.current?.attachments?.some((a) => a.localPath === localPath));
    const stillInDraft = allAttachments.some((a) => a.id !== att.id && a.localPath === localPath);
    if (!inBase && !stillInDraft) {
      sessionCapturedPathsRef.current.delete(localPath);
      cleanupUnreferencedLocalPaths([localPath]);
    }
  };

  return {
    activeMediaSettings,
    attachmentError,
    setAttachmentError,
    mediaBusy,
    sessionCapturedPathsRef,
    cleanupUnreferencedLocalPaths,
    cleanupAbortedSessionMedia,
    handleFilesSelected,
    handleCaptureMedia,
    handlePickFiles,
    handleRemoveAttachment,
  };
}
