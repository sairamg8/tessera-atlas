import { useEffect, useRef } from "react";
import type { CanvasBoard, CanvasNode } from "../../types/vault";

/**
 * When a note's own whiteboard opens (Page -> Whiteboard), frame its content
 * once so the note card is on screen, on desktop as well as phones. Plain
 * canvas boards keep their existing behaviour.
 */
export function useFitNoteWhiteboard(
  activeBoardId: string,
  boards: CanvasBoard[],
  nodes: CanvasNode[],
  fitNodesInView: (nodes: CanvasNode[], pad?: number) => boolean
) {
  const fittedRef = useRef<string | null>(null);
  const isNoteBoard = Boolean(boards.find((b) => b.id === activeBoardId)?.noteId);

  useEffect(() => {
    if (!isNoteBoard) {
      fittedRef.current = null;
      return;
    }
    if (fittedRef.current === activeBoardId || nodes.length === 0) return;
    const raf = window.requestAnimationFrame(() => {
      if (fitNodesInView(nodes, 96)) fittedRef.current = activeBoardId;
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isNoteBoard, activeBoardId, nodes, fitNodesInView]);
}
