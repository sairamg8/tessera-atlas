import { CalendarClock, ArrowRight } from "lucide-react";
import type { TesseraItem } from "@tessera/core";

interface OverdueCarryoverBannerProps {
  overdueItems: TesseraItem[];
  floating?: boolean;
  onRollOverAll: () => void;
  onShowAllTime: () => void;
}

export function OverdueCarryoverBanner({
  overdueItems,
  floating = false,
  onRollOverAll,
  onShowAllTime
}: OverdueCarryoverBannerProps) {
  if (!overdueItems.length) return null;

  const previewKeys = overdueItems.slice(0, 3).map((item) => item.key).join(", ");
  const extraCount = overdueItems.length > 3 ? ` +${overdueItems.length - 3}` : "";

  return (
    <div
      className={`overdue-banner ${floating ? "overdue-banner-floating" : ""}`}
      role="status"
      onPointerDown={floating ? (e) => e.stopPropagation() : undefined}
    >
      <div className="overdue-banner-info">
        <CalendarClock size={15} className="overdue-banner-icon" />
        <span className="overdue-banner-text">
          <strong>{overdueItems.length} overdue</strong>{" "}
          {overdueItems.length === 1 ? "task" : "tasks"} from earlier ({previewKeys}{extraCount})
        </span>
      </div>
      <div className="overdue-banner-actions">
        <button
          type="button"
          className="pill-btn overdue-review-btn"
          onClick={onShowAllTime}
        >
          Review
        </button>
        <button
          type="button"
          className="primary-btn overdue-move-btn"
          onClick={onRollOverAll}
        >
          <span>Move to Today</span>
          <ArrowRight size={13} />
        </button>
      </div>
    </div>
  );
}
