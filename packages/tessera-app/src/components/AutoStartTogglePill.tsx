import { Play } from "lucide-react";

interface AutoStartTogglePillProps {
  checked: boolean;
  hasActiveFocus: boolean;
  onToggle: () => void;
  compact?: boolean;
  className?: string;
}

/** Shared per-task auto-start switch pill used across Zen and Table quick-add creation UIs. */
export function AutoStartTogglePill({
  checked,
  hasActiveFocus,
  onToggle,
  compact = false,
  className = ""
}: AutoStartTogglePillProps) {
  const label = checked
    ? hasActiveFocus
      ? compact ? "Switch" : "Switch & start"
      : compact ? "Start" : "Auto-start: On"
    : compact ? "Add only" : "Auto-start: Off";

  const title = checked
    ? hasActiveFocus
      ? "Will ask to hold active focus and start this task on create"
      : "Starts focus timer immediately when created"
    : "Creates task without starting the focus timer";

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className={`pill-btn autostart-toggle-pill ${checked ? "is-on" : ""} ${className}`.trim()}
      onClick={onToggle}
      title={title}
    >
      <Play size={compact ? 11 : 12} />
      <span>{label}</span>
    </button>
  );
}
