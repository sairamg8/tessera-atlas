import { useLayoutEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

interface FocusPortalProps {
  children: ReactNode;
  androidUi?: boolean;
}

export function FocusPortal({ children, androidUi = false }: FocusPortalProps) {
  const [host, setHost] = useState<HTMLElement | null>(() => {
    if (typeof document === "undefined") return null;
    return document.querySelector<HTMLElement>(".atlas-focus-portal-host");
  });

  useLayoutEffect(() => {
    if (typeof document === "undefined") return;
    const next = document.querySelector<HTMLElement>(".atlas-focus-portal-host");
    if (next && next !== host) setHost(next);
  }, [host]);

  if (typeof document === "undefined") return children;
  const target = host ?? document.body;
  const scoped = (
    <div className={androidUi ? "atlas-focus-portal is-android-ui" : "atlas-focus-portal"} style={{ display: "contents" }}>
      {children}
    </div>
  );
  if (host) return createPortal(scoped, target);
  return createPortal(
    <div className="atlas-scope-tessera" style={{ display: "contents" }}>
      {scoped}
    </div>,
    target
  );
}
