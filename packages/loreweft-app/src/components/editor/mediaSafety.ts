export function isSafeMediaSrc(raw: string): boolean {
  const s = raw.trim().toLowerCase();
  if (!s) return false;
  if (s.startsWith("javascript:") || s.startsWith("vbscript:")) return false;
  if (s.startsWith("data:text/html") || s.startsWith("data:image/svg+xml")) return false;
  return true;
}

export function isSafePdfIframeUrl(url: string | null): boolean {
  if (!url) return false;
  const s = url.trim().toLowerCase();
  return (
    s.startsWith("blob:") ||
    s.startsWith("loreweft-asset:") ||
    s.startsWith("http://loreweft-asset.localhost/")
  );
}
