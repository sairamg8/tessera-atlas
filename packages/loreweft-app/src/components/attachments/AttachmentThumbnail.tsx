import { useEffect, useState } from "react";
import { FileAudio, FileImage, FileText, FileVideo, Paperclip } from "lucide-react";
import {
  getAttachmentKind,
  resolveAssetUrl,
  resolveAssetUrlSync,
} from "../../lib/assetResolver";
import type { VaultAttachment } from "../../types/vault";

export function AttachmentKindFallback({
  kind,
  fileName,
}: {
  kind: ReturnType<typeof getAttachmentKind>;
  fileName: string;
}) {
  const Icon =
    kind === "image"
      ? FileImage
      : kind === "pdf"
      ? FileText
      : kind === "audio"
      ? FileAudio
      : kind === "video"
      ? FileVideo
      : Paperclip;

  return (
    <div
      style={{
        width: "100%",
        height: 132,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        background: "var(--bg-sidebar)",
        color: "var(--accent)",
      }}
    >
      <Icon size={28} />
      <span
        style={{
          fontSize: "var(--text-micro)",
          fontFamily: "var(--font-mono)",
          color: "var(--text-muted)",
          textTransform: "uppercase",
        }}
      >
        {fileName.split(".").pop() || kind}
      </span>
    </div>
  );
}

export function AttachmentThumbnail({
  att,
  workspaceId,
  isLocalDisk,
}: {
  att: VaultAttachment;
  workspaceId: string;
  isLocalDisk: boolean;
}) {
  const kind = getAttachmentKind(att.mimeType, att.relPath);
  const [url, setUrl] = useState<string | null>(() =>
    kind === "image" ? resolveAssetUrlSync(att.relPath, workspaceId, isLocalDisk) : null
  );
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
    if (kind !== "image") {
      setUrl(null);
      return;
    }
    const sync = resolveAssetUrlSync(att.relPath, workspaceId, isLocalDisk);
    if (sync) {
      setUrl(sync);
      return;
    }
    let alive = true;
    void resolveAssetUrl(att.relPath, workspaceId, isLocalDisk).then((u) => {
      if (alive) setUrl(u);
    });
    return () => {
      alive = false;
    };
  }, [att.relPath, kind, workspaceId, isLocalDisk]);

  if (kind === "image" && url && !imgError) {
    return (
      <img
        src={url}
        alt={att.fileName}
        onError={() => setImgError(true)}
        style={{ width: "100%", height: 132, objectFit: "cover", display: "block" }}
      />
    );
  }

  return <AttachmentKindFallback kind={kind} fileName={att.fileName} />;
}
