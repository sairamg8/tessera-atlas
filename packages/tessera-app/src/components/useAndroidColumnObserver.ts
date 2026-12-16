import { useEffect, type Dispatch, type MutableRefObject, type RefObject, type SetStateAction } from "react";

interface Args {
  androidUi?: boolean;
  gridRef: RefObject<HTMLDivElement | null>;
  colRefs: MutableRefObject<Record<string, HTMLDivElement | null>>;
  columnKeys: string[];
  programmaticScrollUntilRef: MutableRefObject<number>;
  programmaticTargetColRef: MutableRefObject<string | null>;
  setActiveAndroidCol: Dispatch<SetStateAction<string | null>>;
  /** Changes whenever the board tab or its column set changes, so the observer re-attaches. */
  resetKey: string;
}

/** Tracks which kanban column is most visible in the horizontally-scrolling Android grid. */
export function useAndroidColumnObserver({
  androidUi,
  gridRef,
  colRefs,
  columnKeys,
  programmaticScrollUntilRef,
  programmaticTargetColRef,
  setActiveAndroidCol,
  resetKey
}: Args) {
  useEffect(() => {
    if (!androidUi || !gridRef.current || typeof IntersectionObserver === "undefined") return;
    const root = gridRef.current;
    const observer = new IntersectionObserver(
      (entries) => {
        let bestKey: string | null = null;
        let bestRatio = 0;
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= bestRatio) {
            bestRatio = entry.intersectionRatio;
            bestKey = (entry.target as HTMLElement).dataset.colKey ?? null;
          }
        }
        if (bestKey && bestRatio >= 0.55) {
          if (Date.now() < programmaticScrollUntilRef.current) {
            if (bestKey !== programmaticTargetColRef.current) return;
            programmaticScrollUntilRef.current = 0;
            programmaticTargetColRef.current = null;
          }
          setActiveAndroidCol(bestKey);
        }
      },
      { root, threshold: [0.55, 0.75] }
    );
    for (const key of columnKeys) {
      const node = colRefs.current[key];
      if (node) observer.observe(node);
    }
    return () => observer.disconnect();
  }, [androidUi, resetKey]);
}
