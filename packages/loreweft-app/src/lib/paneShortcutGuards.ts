export interface GuardClosestElement {
  closest?: (selector: string) => unknown;
}

export interface LoreweftShortcutKeyInput {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}

const HIDDEN_PANE_SELECTOR =
  ".atlas-pane.is-hidden, .atlas-knowledge-modal-host.is-hidden, [aria-hidden='true'], [inert], [hidden]";
const FOREIGN_SCOPE_SELECTOR = ".atlas-scope-tessera, .atlas-palette-backdrop";
export const MODAL_OVERLAY_SELECTOR =
  ".atlas-palette-backdrop, .atlas-modal-host .lw-modal-backdrop, .atlas-modal-host .cmd-backdrop, .cmd-backdrop, .lw-modal-backdrop, .modal-backdrop, .android-sheet-backdrop, .focus-popover-backdrop";
const FOREIGN_MODAL_OVERLAY_SELECTOR =
  ".atlas-palette-backdrop, .modal-backdrop, .android-sheet-backdrop, .focus-popover-backdrop, .atlas-modal-host:not(.atlas-knowledge-modal-host) .lw-modal-backdrop, .atlas-modal-host:not(.atlas-knowledge-modal-host) .cmd-backdrop";

function hasVisibleSelectorMatch(selector: string): boolean {
  if (typeof document === "undefined") return false;
  const matches = document.querySelectorAll(selector);
  for (const el of matches) {
    if (!el.closest(HIDDEN_PANE_SELECTOR)) return true;
  }
  return false;
}

export function isForeignOrHiddenPaneTarget(
  target: unknown,
  activeElement: GuardClosestElement | null | undefined,
  ownPaneElement?: GuardClosestElement | null,
  hasModalOverlay = false
): boolean {
  if (hasModalOverlay) return true;
  if (ownPaneElement?.closest?.(HIDDEN_PANE_SELECTOR)) return true;
  const targetEl = target && typeof target === "object" ? (target as GuardClosestElement) : null;
  if (targetEl?.closest?.(FOREIGN_SCOPE_SELECTOR)) return true;
  if (activeElement?.closest?.(FOREIGN_SCOPE_SELECTOR)) return true;
  return false;
}

export function hasOpenLoreweftOrAtlasOverlay(): boolean {
  return hasVisibleSelectorMatch(MODAL_OVERLAY_SELECTOR);
}

export function hasOpenForeignLoreweftOverlay(): boolean {
  return hasVisibleSelectorMatch(FOREIGN_MODAL_OVERLAY_SELECTOR);
}

export function resolveLoreweftAppShortcutAction(
  isActive: boolean,
  e: LoreweftShortcutKeyInput,
  activeMode: string,
  activeElement?: GuardClosestElement | null,
  ownPaneElement?: GuardClosestElement | null,
  hasForeignOverlay = hasOpenForeignLoreweftOverlay()
): "none" | "escape" | "toggle_palette" | "open_daily_note" {
  if (!isActive) return "none";
  if (isForeignOrHiddenPaneTarget(null, activeElement, ownPaneElement, hasForeignOverlay)) {
    return "none";
  }

  if (e.key === "Escape") {
    return "escape";
  }

  if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) {
    return "none";
  }

  const key = e.key.toLowerCase();
  if (key === "k" || key === "o") {
    return "toggle_palette";
  }
  if (key === "d" && activeMode !== "canvas") {
    return "open_daily_note";
  }
  return "none";
}

export function isLoreweftFindShortcut(
  isActive: boolean,
  e: LoreweftShortcutKeyInput,
  target: unknown,
  activeElement?: GuardClosestElement | null,
  ownPaneElement?: GuardClosestElement | null,
  hasModalOverlay = hasOpenLoreweftOrAtlasOverlay()
): boolean {
  if (!isActive) return false;
  if (isForeignOrHiddenPaneTarget(target, activeElement, ownPaneElement, hasModalOverlay)) {
    return false;
  }
  return Boolean((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f");
}
