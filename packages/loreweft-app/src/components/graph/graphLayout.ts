export interface PositionedNode {
  id: string;
  title: string;
  x: number;
  y: number;
}

/** Positions live notes on a circle, preserving (and rescaling) positions of nodes that already exist. */
export function layoutGraphNodes(
  liveNotes: Array<{ id: string; title: string }>,
  prevNodes: PositionedNode[],
  prevSize: { w: number; h: number },
  width: number,
  height: number
): PositionedNode[] {
  const cx = width / 2;
  const cy = height / 2;
  const scaleX = prevSize.w > 10 ? width / prevSize.w : 1;
  const scaleY = prevSize.h > 10 ? height / prevSize.h : 1;
  const radius = Math.max(40, Math.min(width, height) * 0.3);
  const existing = new Map(prevNodes.map((n) => [n.id, n]));

  return liveNotes.map((n, idx) => {
    const prev = existing.get(n.id);
    if (prev) {
      return {
        ...prev,
        title: n.title,
        x: liveNotes.length === 1 ? cx : prev.x * scaleX,
        y: liveNotes.length === 1 ? cy : prev.y * scaleY,
      };
    }
    if (liveNotes.length === 1) {
      return { id: n.id, title: n.title, x: cx, y: cy };
    }
    const angle = (idx / Math.max(1, liveNotes.length)) * Math.PI * 2 - Math.PI / 2;
    return {
      id: n.id,
      title: n.title,
      x: cx + Math.cos(angle) * radius,
      y: cy + Math.sin(angle) * radius,
    };
  });
}
