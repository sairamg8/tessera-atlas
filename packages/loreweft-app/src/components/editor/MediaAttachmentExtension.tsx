import { useEffect, useState } from "react";
import { Node, mergeAttributes } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { MediaAudioBlock, MediaFileBlock, MediaImageBlock, MediaVideoBlock } from "./MediaBlocks";
import { MediaLightbox } from "./MediaLightbox";
import { isSafeMediaSrc } from "./mediaSafety";
import {
  getAttachmentKind,
  resolveAssetUrl,
  resolveAssetUrlSync,
} from "../../lib/assetResolver";
import { registerLoreweftBackHandler } from "../../lib/backStack";
import { useVaultStore } from "../../store/useVaultStore";

function MediaAttachmentView({ node, updateAttributes, deleteNode, selected }: NodeViewProps) {
  const src = String(node.attrs.src ?? "");
  const alt = String(node.attrs.alt ?? "");
  const width = Number(node.attrs.width ?? 100);
  const explicitKind = String(node.attrs.kind ?? "");
  const kind = (explicitKind || getAttachmentKind(undefined, src)) as
    | "image"
    | "pdf"
    | "audio"
    | "video"
    | "file";

  const { activeWorkspaceId, workspaces, openAttachmentExternal } = useVaultStore();
  const activeWs = workspaces.find((w) => w.id === activeWorkspaceId);
  const isLocalDisk = activeWs?.storageKind === "local-folder";

  const [resolvedUrl, setResolvedUrl] = useState<string | null>(() =>
    resolveAssetUrlSync(src, activeWorkspaceId, isLocalDisk)
  );
  const [lightboxOpen, setLightboxOpen] = useState(false);

  useEffect(() => {
    if (!lightboxOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setLightboxOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    const offBack = registerLoreweftBackHandler(() => {
      setLightboxOpen(false);
      return true;
    }, 30);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      offBack();
    };
  }, [lightboxOpen]);

  useEffect(() => {
    let alive = true;
    const sync = resolveAssetUrlSync(src, activeWorkspaceId, isLocalDisk);
    if (sync) {
      setResolvedUrl(sync);
      return;
    }
    void resolveAssetUrl(src, activeWorkspaceId, isLocalDisk).then((url) => {
      if (alive) setResolvedUrl(url);
    });
    return () => {
      alive = false;
    };
  }, [src, activeWorkspaceId, isLocalDisk]);

  const fileName = alt || src.split("/").pop() || "Attachment";
  const blockProps = {
    src,
    alt,
    width,
    kind,
    fileName,
    resolvedUrl,
    deleteNode,
    openAttachmentExternal,
    setLightboxOpen,
    updateAttributes,
  };

  return (
    <NodeViewWrapper
      as="div"
      className={`lw-media-block ${selected ? "selected" : ""}`}
      style={{
        margin: "14px 0",
        position: "relative",
        borderRadius: 10,
        outline: selected ? "2px solid var(--accent)" : "none",
        outlineOffset: 2,
      }}
      contentEditable={false}
    >
      {kind === "image" ? (
        <MediaImageBlock {...blockProps} />
      ) : kind === "audio" ? (
        <MediaAudioBlock {...blockProps} />
      ) : kind === "video" ? (
        <MediaVideoBlock {...blockProps} />
      ) : (
        <MediaFileBlock {...blockProps} />
      )}

      {lightboxOpen && resolvedUrl && typeof document !== "undefined" && (
        <MediaLightbox
          src={src}
          kind={kind}
          fileName={fileName}
          resolvedUrl={resolvedUrl}
          onClose={() => setLightboxOpen(false)}
          openAttachmentExternal={openAttachmentExternal}
        />
      )}
    </NodeViewWrapper>
  );
}

export const MediaAttachment = Node.create({
  name: "mediaAttachment",
  group: "block",
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      src: { default: "" },
      alt: { default: "" },
      kind: { default: "image" },
      width: { default: 100 },
    };
  },

  parseHTML() {
    return [
      {
        tag: "div[data-media-attachment]",
        getAttrs: (el) => {
          const dom = el as HTMLElement;
          const rawSrc = dom.getAttribute("data-src") || "";
          return {
            src: isSafeMediaSrc(rawSrc) ? rawSrc : "",
            alt: dom.getAttribute("data-alt") || "",
            kind: dom.getAttribute("data-kind") || "file",
            width: Number(dom.getAttribute("data-width") || 100),
          };
        },
      },
      {
        tag: "img[src]",
        getAttrs: (el) => {
          const dom = el as HTMLElement;
          return {
            src: dom.getAttribute("src") || "",
            alt: dom.getAttribute("alt") || "",
            kind: "image",
            width: 100,
          };
        },
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-media-attachment": "true",
        "data-src": HTMLAttributes.src,
        "data-alt": HTMLAttributes.alt,
        "data-kind": HTMLAttributes.kind,
        "data-width": HTMLAttributes.width,
      }),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(MediaAttachmentView);
  },
});
