/**
 * Error text and error popups shared by the Atlas shell, Loreweft and Tessera.
 *
 * Tauri commands reject with plain strings, not `Error` objects, so the old
 * `err instanceof Error ? err.message : "Fallback"` pattern hid every real native error
 * behind the fallback text. `errorText` keeps the real message; `reportError` also shows it
 * in the shell's error popup (stays while hovered, then clears).
 */

export const ATLAS_ERROR_EVENT = "atlas:error";

export interface AtlasErrorDetail {
  /** What failed, e.g. "Google Sign-In failed". */
  title: string;
  /** The real error text (equal to `title` when nothing better is known). */
  message: string;
}

/** The most specific text an unknown thrown value carries, else `fallback`. */
export function errorText(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) return err.message;
  if (typeof err === "string" && err.trim()) return err;
  if (err && typeof err === "object") {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === "string" && msg.trim()) return msg;
  }
  return fallback;
}

/** Shows `title` + the real error in the error popup and returns the real text. */
export function reportError(err: unknown, title: string): string {
  const message = errorText(err, title);
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    const detail: AtlasErrorDetail = { title, message };
    window.dispatchEvent(new CustomEvent(ATLAS_ERROR_EVENT, { detail }));
  }
  return message;
}
