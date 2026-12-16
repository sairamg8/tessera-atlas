import { useCallback, useEffect, useRef, useState } from "react";
import { ATLAS_ERROR_EVENT, type AtlasErrorDetail } from "@atlas/shared";
import { ERROR_POPUP_AFTER_HOVER_MS, ERROR_POPUP_MS, pushErrorItem, type ErrorPopupItem } from "./errorPopupModel.ts";

function ErrorPopupCard({ item, onClose }: { item: ErrorPopupItem; onClose: () => void }) {
  const timer = useRef<number | null>(null);
  const arm = useCallback(
    (ms: number) => {
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(onClose, ms);
    },
    [onClose]
  );
  // Re-armed whenever the same error repeats (its id changes).
  useEffect(() => {
    arm(ERROR_POPUP_MS);
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, [arm, item.id]);

  const showDetail = item.message !== item.title;
  return (
    <div
      className="atlas-error-popup"
      role="alert"
      onMouseEnter={() => {
        if (timer.current !== null) window.clearTimeout(timer.current);
        timer.current = null;
      }}
      onMouseLeave={() => arm(ERROR_POPUP_AFTER_HOVER_MS)}
      onFocus={() => {
        if (timer.current !== null) window.clearTimeout(timer.current);
      }}
      onBlur={() => arm(ERROR_POPUP_AFTER_HOVER_MS)}
    >
      <div className="atlas-error-popup__head">
        <strong>{item.title}</strong>
        {item.count > 1 && <span className="atlas-error-popup__count">×{item.count}</span>}
        <button type="button" className="atlas-error-popup__close" aria-label="Dismiss error" onClick={onClose}>
          ×
        </button>
      </div>
      {showDetail && <div className="atlas-error-popup__msg">{item.message}</div>}
    </div>
  );
}

/**
 * Shows real error messages from both apps. An error stays while the pointer is over it (or it
 * has focus) and clears a few seconds after; × closes it at once. Listens to `atlas:error`
 * (`reportError` in @atlas/shared) and Loreweft's `loreweft:save-error`.
 */
export function ErrorPopups() {
  const [items, setItems] = useState<ErrorPopupItem[]>([]);
  const seq = useRef(0);

  useEffect(() => {
    const add = (detail: AtlasErrorDetail) => {
      seq.current += 1;
      const id = seq.current;
      setItems((cur) => pushErrorItem(cur, detail, id));
    };
    const onAtlas = (e: Event) => {
      const d = (e as CustomEvent<AtlasErrorDetail>).detail;
      if (d?.message) add({ title: d.title || "Something went wrong", message: d.message });
    };
    const onLoreweft = (e: Event) => {
      const d = (e as CustomEvent<{ kind?: string; message?: string }>).detail;
      const kind = d?.kind ?? "data";
      add({
        title: `Couldn't save your ${kind}`,
        message:
          d?.message ??
          `Changes are kept in the recovery journal. Keep the app open and export a backup.`,
      });
    };
    window.addEventListener(ATLAS_ERROR_EVENT, onAtlas);
    window.addEventListener("loreweft:save-error", onLoreweft);
    return () => {
      window.removeEventListener(ATLAS_ERROR_EVENT, onAtlas);
      window.removeEventListener("loreweft:save-error", onLoreweft);
    };
  }, []);

  if (items.length === 0) return null;
  return (
    <div className="atlas-error-stack" aria-live="assertive">
      {items.map((item) => (
        <ErrorPopupCard
          key={`${item.title}\u0000${item.message}`}
          item={item}
          onClose={() => setItems((cur) => cur.filter((i) => i.title !== item.title || i.message !== item.message))}
        />
      ))}
    </div>
  );
}
