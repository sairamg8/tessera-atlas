import { useEffect, useMemo, useState } from "react";
import { Activity, X } from "lucide-react";
import { atlasBus } from "@atlas/shared";
import type { TesseraSnapshot } from "@tessera/core";
import { FocusHeatmapCard } from "@tessera/module/components/FocusHeatmapCard";
import { detectAndroidUi } from "@tessera/module/hooks/useAndroidUi";

interface GlobalFocusActivityModalProps {
  open: boolean;
  onClose: () => void;
  onSelectTask: (itemId: string) => void;
}

export function GlobalFocusActivityModal({
  open,
  onClose,
  onSelectTask
}: GlobalFocusActivityModalProps) {
  const [snap, setSnap] = useState<TesseraSnapshot | null>(
    () => atlasBus.getTesseraState<TesseraSnapshot>()?.snapshot ?? null
  );

  useEffect(() => {
    if (!open) return;
    const sync = () => {
      setSnap(atlasBus.getTesseraState<TesseraSnapshot>()?.snapshot ?? null);
    };
    sync();
    return atlasBus.on("tessera-state-updated", sync);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const sessions = useMemo(
    () => (snap?.sessions ?? []).filter((s) => !s.deletedAt),
    [snap?.sessions]
  );

  const liveItemIds = useMemo(
    () => new Set((snap?.items ?? []).filter((it) => !it.deletedAt).map((it) => it.id)),
    [snap?.items]
  );

  if (!open) return null;

  const androidUi = detectAndroidUi();

  return (
    <div className="lw-modal-backdrop" onClick={onClose}>
      <div
        className="lw-modal-card"
        role="dialog"
        aria-modal="true"
        aria-label="Focus Activity"
        style={{ maxWidth: 820, width: "min(820px, 100%)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="lw-sheet-handle" aria-hidden="true" />
        <div className="lw-modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 650, fontSize: "var(--text-body)" }}>
            <Activity size={18} style={{ color: "var(--accent)" }} />
            <span>Focus Activity</span>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close Focus Activity">
            <X size={20} />
          </button>
        </div>

        <div className="atlas-scope-tessera" style={{ width: "100%", maxWidth: "100%", minWidth: 0, height: "auto", minHeight: 0, overflow: "visible", background: "transparent" }}>
          <div className={androidUi ? "app-root is-android-ui" : "app-root"} style={{ height: "auto", minHeight: 0, overflow: "visible", background: "transparent" }}>
            <FocusHeatmapCard
              sessions={sessions}
              liveItemIds={liveItemIds}
              showTasksBelowNote={false}
              onSelectItem={(itemId) => {
                onClose();
                onSelectTask(itemId);
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
