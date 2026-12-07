export const GOOGLE_DRIVE_FILES_API = "https://www.googleapis.com/drive/v3/files";
export const GOOGLE_DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3/files";

export function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

export function createDriveAuthedFetch(
  initialToken: string,
  refreshToken?: () => Promise<string | null>
): (url: string, init?: RequestInit) => Promise<Response> {
  let token = initialToken;

  const authedFetch = async (
    url: string,
    init: RequestInit = {},
    allowRetry = true
  ): Promise<Response> => {
    const res = await fetch(url, {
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
