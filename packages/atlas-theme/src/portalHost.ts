export type AtlasPortalScope = "knowledge" | "global";

export const ATLAS_MODAL_HOST_CLASS = "atlas-modal-host";
export const ATLAS_KNOWLEDGE_MODAL_HOST_CLASS = "atlas-knowledge-modal-host";

export function getAtlasPortalHost(scope: AtlasPortalScope = "knowledge", doc?: Document): HTMLElement {
  const targetDoc = doc ?? (typeof document !== "undefined" ? document : undefined);
  if (!targetDoc) {
    throw new Error("getAtlasPortalHost requires a DOM environment");
  }
  if (scope === "global") {
    return (
      targetDoc.querySelector<HTMLElement>(`.${ATLAS_MODAL_HOST_CLASS}:not(.${ATLAS_KNOWLEDGE_MODAL_HOST_CLASS})`) ??
      targetDoc.querySelector<HTMLElement>(`.${ATLAS_MODAL_HOST_CLASS}`) ??
      targetDoc.body
    );
  }
  return (
    targetDoc.querySelector<HTMLElement>(`.${ATLAS_KNOWLEDGE_MODAL_HOST_CLASS}`) ??
    targetDoc.querySelector<HTMLElement>(`.${ATLAS_MODAL_HOST_CLASS}`) ??
    targetDoc.querySelector<HTMLElement>(".atlas-scope-loreweft") ??
    targetDoc.body
  );
}
