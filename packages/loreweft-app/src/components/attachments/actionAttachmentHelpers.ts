import { atlasBus } from "@atlas/shared";

export type FilterKind = "all" | "image" | "pdf" | "media" | "file" | "orphans";
export type SourceFilter = "all" | "knowledge" | "action";

export interface ActionAttachmentDto {
  id: string;
  name: string;
  size: number;
  type: string;
  dataUrl?: string | null;
  localPath?: string | null;
  source?: "file" | "photo" | "video";
  thumbnailDataUrl?: string | null;
}

export interface ActionFileEntry {
  id: string;
  itemId: string;
  itemKey: string;
  itemTitle: string;
  updatedAt: number;
  attachment: ActionAttachmentDto;
}

export type AttachmentUsageMap = Map<
  string,
  { noteRefs: Array<{ id: string; title: string; trashed: boolean }>; canvasCount: number }
>;

export function resolveActionMediaSrc(localPath?: string | null): string | null {
  if (!localPath || typeof localPath !== "string") return null;
  const trimmed = localPath.trim();
  if (!trimmed) return null;
  if (typeof window !== "undefined") {
    const cap = (
      window as unknown as {
        Capacitor?: {
          isNativePlatform?: () => boolean;
          convertFileSrc?: (path: string) => string;
        };
        __TAURI_INTERNALS__?: { invoke?: unknown };
      }
    );
    if (cap.Capacitor?.isNativePlatform?.()) {
      if (typeof cap.Capacitor.convertFileSrc === "function") {
        return cap.Capacitor.convertFileSrc(trimmed);
      }
      const normalized = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
      return `https://localhost/_capacitor_file_${encodeURI(normalized)}`;
    }
    if (typeof cap.__TAURI_INTERNALS__?.invoke === "function") {
      const isHttpHost =
        typeof navigator !== "undefined" && /windows|android/i.test(navigator.userAgent);
      const encoded = encodeURIComponent(trimmed);
      return isHttpHost
        ? `http://tessera-media.localhost/media?path=${encoded}`
        : `tessera-media://localhost/media?path=${encoded}`;
    }
  }
  return null;
}

export function collectActionFiles(): ActionFileEntry[] {
  if (typeof window === "undefined") return [];
  let items = atlasBus.getTesseraState()?.snapshot?.items as
    | Array<{
        id: string;
        key: string;
        title: string;
        updatedAt: number;
        deletedAt?: number | null;
        attachments?: ActionAttachmentDto[];
      }>
    | undefined;
  if (!items) {
    try {
      const raw = localStorage.getItem("tessera_flow_snapshot_v1");
      if (raw) {
        const parsed = JSON.parse(raw) as { items?: typeof items };
        if (Array.isArray(parsed?.items)) items = parsed.items;
      }
    } catch {
      // Ignore storage parse error
    }
  }
  if (!Array.isArray(items)) return [];
  const out: ActionFileEntry[] = [];
  for (const it of items) {
    if (it.deletedAt || !Array.isArray(it.attachments)) continue;
    for (const att of it.attachments) {
      out.push({
        id: `${it.id}:${att.id}`,
        itemId: it.id,
        itemKey: it.key,
        itemTitle: it.title || "Untitled Task",
        updatedAt: it.updatedAt || 0,
        attachment: att,
      });
    }
  }
  return out;
}
