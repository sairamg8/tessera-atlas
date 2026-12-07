export type AtlasShellMode = "action" | "knowledge" | "split";
export type AtlasPaneId = "action" | "knowledge";

export function resolveAtlasPaneActivity(
  mode: AtlasShellMode,
  activeSplitPane: AtlasPaneId,
  hasAtlasOverlay: boolean
): { isActionActive: boolean; isKnowledgeActive: boolean } {
  if (hasAtlasOverlay) {
    return { isActionActive: false, isKnowledgeActive: false };
  }
  if (mode === "action") {
    return { isActionActive: true, isKnowledgeActive: false };
  }
  if (mode === "knowledge") {
    return { isActionActive: false, isKnowledgeActive: true };
  }
  return {
    isActionActive: activeSplitPane === "action",
    isKnowledgeActive: activeSplitPane === "knowledge",
  };
}
