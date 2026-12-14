export interface ClosestQueryable {
  tagName?: string;
  isContentEditable?: boolean;
  closest?: (selector: string) => unknown;
}

export interface TesseraShortcutKeyInput {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}

export interface TesseraShortcutContext {
  isActive: boolean;
  otherModalOpen: boolean;
  anyModalOpen: boolean;
  hasZenTarget: boolean;
  activeElement?: ClosestQueryable | null;
  appRootElement?: ClosestQueryable | null;
  foreignOverlayOpen?: boolean;
}

export type TesseraShortcutAction =
  | "none"
  | "toggle_command_palette"
  | "save_zen"
  | "toggle_controls"
  | "escape";

const HIDDEN_PANE_SELECTOR =
  ".atlas-pane.is-hidden, .atlas-knowledge-modal-host.is-hidden, [aria-hidden='true'], [inert], [hidden]";
const FOREIGN_TESSERA_BLOCKER_SELECTOR = ".atlas-scope-loreweft, .atlas-palette-backdrop";
const FOREIGN_MODAL_SELECTOR =
  ".atlas-palette-backdrop, .atlas-cli-backdrop, .atlas-modal-host .lw-modal-backdrop, .atlas-modal-host .cmd-backdrop, .atlas-shell-modal-host .lw-modal-backdrop, .atlas-shell-modal-host .cmd-backdrop";

export function hasOpenForeignTesseraOverlay(): boolean {
  if (typeof document === "undefined") return false;
  const matches = document.querySelectorAll(FOREIGN_MODAL_SELECTOR);
  for (const el of matches) {
    if (!el.closest(HIDDEN_PANE_SELECTOR)) return true;
  }
  return false;
}

export function isTesseraPaneContextAllowed(
  isActive: boolean,
  activeElement?: ClosestQueryable | null,
  appRootElement?: ClosestQueryable | null,
  hasForeignOverlay = hasOpenForeignTesseraOverlay()
): boolean {
  if (!isActive) return false;
  if (hasForeignOverlay) return false;
  if (appRootElement?.closest?.(HIDDEN_PANE_SELECTOR)) return false;
  if (activeElement?.closest?.(FOREIGN_TESSERA_BLOCKER_SELECTOR)) return false;
  return true;
}

export function resolveTesseraShortcutAction(
  e: TesseraShortcutKeyInput,
  ctx: TesseraShortcutContext
): TesseraShortcutAction {
  if (
    !isTesseraPaneContextAllowed(
      ctx.isActive,
      ctx.activeElement,
      ctx.appRootElement,
      ctx.foreignOverlayOpen
    )
  ) {
    return "none";
  }

  const keyLower = e.key.toLowerCase();
  const mod = Boolean(e.metaKey || e.ctrlKey);
  const shift = Boolean(e.shiftKey);
  const alt = Boolean(e.altKey);
  const inExcalidraw = Boolean(ctx.activeElement?.closest?.(".excalidraw"));

  if (mod && !shift && !alt && keyLower === "k" && !ctx.otherModalOpen && !inExcalidraw) {
    return "toggle_command_palette";
  }

  if (mod && !shift && !alt && keyLower === "s" && ctx.hasZenTarget && !ctx.anyModalOpen) {
    return "save_zen";
  }

  const tag = ctx.activeElement?.tagName ?? "";
  const isTyping =
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    Boolean(ctx.activeElement?.isContentEditable);

  if (keyLower === "h" && !mod && !alt && !ctx.anyModalOpen && !isTyping && !inExcalidraw) {
    return "toggle_controls";
  }

  if (e.key === "Escape") {
    return "escape";
  }

  return "none";
}
