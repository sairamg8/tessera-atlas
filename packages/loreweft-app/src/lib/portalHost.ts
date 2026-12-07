import { getAtlasPortalHost } from "@atlas/theme";

/**
 * Returns the scoped Loreweft modal portal host inside `.atlas-knowledge-modal-host`
 * (or `.atlas-modal-host` fallback) so that PostCSS-scoped `.atlas-scope-loreweft` styles
 * apply, modals render above drawers/sidebars, and Knowledge portals hide cleanly on mode switch.
 */
export function getLoreweftPortalTarget(): HTMLElement {
  return getAtlasPortalHost("knowledge");
}
