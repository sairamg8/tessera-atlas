/**
 * Returns the scoped Loreweft modal portal host inside `.atlas-modal-host` so that
 * PostCSS-scoped `.atlas-scope-loreweft` styles apply and modals render above drawers/sidebars.
 */
export function getLoreweftPortalTarget(): HTMLElement {
  if (typeof document === "undefined") {
    throw new Error("getLoreweftPortalTarget requires a DOM environment");
  }
  return (
    document.querySelector<HTMLElement>(".atlas-modal-host") ??
    document.querySelector<HTMLElement>(".atlas-scope-loreweft") ??
    document.body
  );
}
