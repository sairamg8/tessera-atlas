import type { VaultStore } from "../../store/vaultTypes";

type Args = Pick<
  VaultStore,
  "canvasBoards" | "activeCanvasBoardId" | "createCanvasBoard" | "switchCanvasBoard" | "setMode" | "setSidebarOpen"
>;

/** Close-sidebar-on-narrow-screens helper and the "open canvas" shortcut that ensures a board exists. */
export function useSidebarMobileActions({
  canvasBoards,
  activeCanvasBoardId,
  createCanvasBoard,
  switchCanvasBoard,
  setMode,
  setSidebarOpen
}: Args) {
  const closeOnMobile = () => {
    const scopeEl = document.querySelector<HTMLElement>(".atlas-scope-loreweft");
    const containerWidth = scopeEl?.clientWidth ?? 0;
    const effectiveWidth =
      containerWidth > 0 ? Math.min(window.innerWidth, containerWidth) : window.innerWidth;
    if (effectiveWidth <= 900) setSidebarOpen(false);
  };

  const openCanvasShortcut = () => {
    if (canvasBoards.length === 0) {
      createCanvasBoard("Main Canvas");
    } else if (!canvasBoards.some((b) => b.id === activeCanvasBoardId)) {
      switchCanvasBoard(canvasBoards[0].id);
    }
    setMode("canvas");
    closeOnMobile();
  };

  return { closeOnMobile, openCanvasShortcut };
}
