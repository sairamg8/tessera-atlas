import type { VaultGet, VaultSet, VaultStore } from "../vaultTypes.ts";

import { createCanvasHistoryActions } from "./canvasHistoryActions.ts";
import { createCanvasNodeActions } from "./canvasNodeActions.ts";
import { createCanvasBoardActions } from "./canvasBoardActions.ts";
import { createNoteWhiteboardActions } from "./noteWhiteboardActions.ts";

export function createCanvasSlice(
  set: VaultSet,
  get: VaultGet
): Pick<
  VaultStore,
  | "pushCanvasHistory"
  | "commitCanvasSave"
  | "undoCanvas"
  | "redoCanvas"
  | "moveCanvasNode"
  | "addCanvasNode"
  | "updateCanvasNodes"
  | "updateCanvasEdges"
  | "addStickyNode"
  | "addNoteCard"
  | "updateStickyNode"
  | "updateStickyTitle"
  | "deleteCanvasNode"
  | "deleteCanvasSelection"
  | "duplicateCanvasNodes"
  | "promoteStickyToNote"
  | "addCanvasEdge"
  | "createCanvasBoard"
  | "switchCanvasBoard"
  | "renameCanvasBoard"
  | "deleteCanvasBoard"
  | "openNoteWhiteboard"
  | "openNotePage"
  | "toggleNoteMode"
  | "setNewNoteMode"
> {
  return {
    ...createCanvasHistoryActions(set, get),
    ...createCanvasNodeActions(set, get),
    ...createCanvasBoardActions(set, get),
    ...createNoteWhiteboardActions(set, get),
  };
}
