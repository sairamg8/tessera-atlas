import { resilientFetch } from "./sync/resilientFetch.ts";

export const GOOGLE_DRIVE_FILES_API = "https://www.googleapis.com/drive/v3/files";
export const GOOGLE_DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3/files";

/**
 * Isolated Google Drive namespace for Tessera Atlas (hybrid Action + Knowledge).
 * Intentionally distinct from standalone Tessera Notes (`tessera_sync_v1.json`)
 * and standalone Loreweft (`Loreweft Sync` / `loreweft-ws-*.enc.json`).
 */
export const ATLAS_DRIVE_FOLDER_NAME = "Tessera Atlas Sync";
export const ATLAS_ACTION_SYNC_FILENAME = "atlas_action_v1.json";
export const ATLAS_ACTION_BLOB_PREFIX = "atlas-action-blob-";
export const ATLAS_KNOWLEDGE_REGISTRY_FILENAME = "atlas-knowledge-registry.enc.json";
export const ATLAS_KNOWLEDGE_WS_PREFIX = "atlas-knowledge-ws-";
export const ATLAS_KNOWLEDGE_BLOB_PREFIX = "atlas-knowledge-blob-";

export function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

export function buildParentedDriveNameQuery(filename: string, folderId: string): string {
  return `name='${escapeDriveQueryValue(filename)}' and '${escapeDriveQueryValue(folderId)}' in parents and trashed=false`;
}

export function buildAppDataDriveNameQuery(filename: string): string {
  return `name='${escapeDriveQueryValue(filename)}' and 'appDataFolder' in parents and trashed=false`;
}

export type DriveFetch = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * Resolves or creates the dedicated `"Tessera Atlas Sync"` folder in Google Drive.
 * - Throws on HTTP 401 or unexpected failures so callers trigger token refresh instead of falling back to appDataFolder.
 * - Returns `null` only on HTTP 403 when the OAuth grant lacks `drive.file` scope.
 * - Orders deterministically by `createdTime asc` if duplicate folders exist.
 */
export async function ensureAtlasDriveFolderId(authedFetch: DriveFetch): Promise<string | null> {
  const q = encodeURIComponent(
    `name='${escapeDriveQueryValue(ATLAS_DRIVE_FOLDER_NAME)}' and mimeType='application/vnd.google-apps.folder' and trashed=false`
  );
  const res = await authedFetch(
    `${GOOGLE_DRIVE_FILES_API}?spaces=drive&q=${q}&orderBy=createdTime&fields=files(id)`
  );
  if (res.status === 403) return null;
  if (!res.ok) throw new Error(`Drive folder lookup failed (${res.status})`);
  const data = (await res.json()) as { files?: Array<{ id: string }> };
  if (data.files?.[0]?.id) return data.files[0].id;

  const createRes = await authedFetch(`${GOOGLE_DRIVE_FILES_API}?fields=id`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: ATLAS_DRIVE_FOLDER_NAME,
      mimeType: "application/vnd.google-apps.folder"
    })
  });
  if (createRes.status === 403) return null;
  if (!createRes.ok) throw new Error(`Drive folder create failed (${createRes.status})`);
  const created = (await createRes.json()) as { id?: string };
  return created.id ?? null;
}

export function createDriveAuthedFetch(
  initialToken: string,
  refreshToken?: () => Promise<string | null>
): DriveFetch {
  let token = initialToken;

  const authedFetch = async (
    url: string,
    init: RequestInit = {},
    allowRetry = true
  ): Promise<Response> => {
    const res = await resilientFetch(url, {
      ...init,
      headers: {
        ...(init.headers || {}),
        Authorization: `Bearer ${token}`
      }
    });
    if (res.status === 401 && allowRetry && refreshToken) {
      const nextToken = await refreshToken();
      if (nextToken) {
        token = nextToken;
        return authedFetch(url, init, false);
      }
    }
    return res;
  };

  return (url, init) => authedFetch(url, init, true);
}

export function buildDriveMultipartBody(
  metadata: Record<string, unknown>,
  payload: string,
  options?: {
    boundaryPrefix?: string;
    contentType?: string;
  }
): { boundary: string; contentTypeHeader: string; body: string } {
  const prefix = options?.boundaryPrefix ?? "atlas";
  const contentType = options?.contentType ?? "application/json";
  const unique =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2);
  const boundary = `${prefix}_${unique}`;
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\nContent-Type: ${contentType}\r\n\r\n${payload}\r\n--${boundary}--`;
  return {
    boundary,
    contentTypeHeader: `multipart/related; boundary=${boundary}`,
    body
  };
}
