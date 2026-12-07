/**
 * Returns the scoped Loreweft modal portal host inside `.atlas-knowledge-modal-host`
 * (or `.atlas-modal-host` fallback) so that PostCSS-scoped `.atlas-scope-loreweft` styles
 * apply, modals render above drawers/sidebars, and Knowledge portals hide cleanly on mode switch.
 */
export function getLoreweftPortalTarget(): HTMLElement {
  if (typeof document === "undefined") {
    throw new Error("getLoreweftPortalTarget requires a DOM environment");
  }
  return (
    document.querySelector<HTMLElement>(".atlas-knowledge-modal-host") ??
    document.querySelector<HTMLElement>(".atlas-modal-host") ??
    document.querySelector<HTMLElement>(".atlas-scope-loreweft") ??
    document.body
  );
}
