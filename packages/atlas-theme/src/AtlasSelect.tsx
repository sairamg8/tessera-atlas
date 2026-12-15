import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

export interface AtlasSelectOption<T extends string = string> {
  value: T;
  label: string;
  description?: string;
  disabled?: boolean;
}

export interface AtlasSelectProps<T extends string = string> {
  value: T;
  options: ReadonlyArray<AtlasSelectOption<T>>;
  onChange: (value: T) => void;
  ariaLabel?: string;
  title?: string;
  className?: string;
  menuClassName?: string;
  placeholder?: string;
  disabled?: boolean;
  size?: "sm" | "md";
  align?: "left" | "right";
  fullWidth?: boolean;
  dataStatus?: string;
  dataS?: string;
}

interface MenuCoords {
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
  minWidth: number;
  maxHeight: number;
}

/**
 * Shared accessible custom Select dropdown styled cleanly for Light & Obsidian Inter themes.
 */
export function AtlasSelect<T extends string = string>({
  value,
  options,
  onChange,
  ariaLabel,
  title,
  className = "",
  menuClassName = "",
  placeholder = "Select…",
  disabled = false,
  size = "sm",
  align = "left",
  fullWidth = false,
  dataStatus,
  dataS,
}: AtlasSelectProps<T>) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [coords, setCoords] = useState<MenuCoords | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const listId = useId();

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) ?? null,
    [options, value]
  );

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el || typeof window === "undefined") return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = Math.min(window.visualViewport?.height ?? window.innerHeight, window.innerHeight);
    const spaceBelow = vh - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const openUp = spaceBelow < 180 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(140, Math.min(280, openUp ? spaceAbove : spaceBelow));
    const minWidth = Math.min(Math.max(rect.width, 148), Math.max(148, vw - 16));
    const next: MenuCoords = { minWidth, maxHeight };
    if (openUp) {
      next.bottom = vh - rect.top + 6;
    } else {
      next.top = rect.bottom + 6;
    }
    if (align === "right") {
      next.right = Math.min(Math.max(8, vw - rect.right), Math.max(8, vw - minWidth - 8));
    } else {
      next.left = Math.max(8, Math.min(rect.left, vw - minWidth - 8));
    }
    setCoords(next);
  }, [align]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    const selectedIdx = options.findIndex((o) => o.value === value && !o.disabled);
    setActiveIndex(selectedIdx >= 0 ? selectedIdx : options.findIndex((o) => !o.disabled));
  }, [open, options, updatePosition, value]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const onScrollOrResize = () => updatePosition();
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", onScrollOrResize);
    window.addEventListener("scroll", onScrollOrResize, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("scroll", onScrollOrResize, true);
    };
  }, [open, updatePosition]);

  const moveFocus = (delta: number) => {
    if (options.length === 0) return;
    let idx = activeIndex;
    for (let i = 0; i < options.length; i++) {
      idx = (idx + delta + options.length) % options.length;
      if (!options[idx]?.disabled) {
        setActiveIndex(idx);
        return;
      }
    }
  };

  const commitIndex = (idx: number) => {
    const opt = options[idx];
    if (!opt || opt.disabled) return;
    if (opt.value !== value) {
      onChange(opt.value);
    }
    setOpen(false);
    triggerRef.current?.focus();
  };

  const portalHost =
    typeof document !== "undefined"
      ? triggerRef.current?.closest(".atlas-shell") ??
        triggerRef.current?.closest(
          ".atlas-scope-tessera:not(.atlas-modal-host):not(.atlas-focus-portal-host), .atlas-scope-loreweft:not(.atlas-modal-host)",
        ) ??
        document.body
      : null;

  const scopeClass = triggerRef.current?.closest(".atlas-scope-tessera")
    ? "atlas-scope-tessera"
    : triggerRef.current?.closest(".atlas-scope-loreweft")
    ? "atlas-scope-loreweft"
    : "";

  const menuEl =
    open && coords && portalHost
      ? createPortal(
          <div
            ref={menuRef}
            id={listId}
            role="listbox"
            aria-label={ariaLabel}
            className={`atlas-select-menu ${scopeClass} ${menuClassName}`.trim()}
            style={{
              position: "fixed",
              top: coords.top !== undefined ? `${coords.top}px` : undefined,
              bottom: coords.bottom !== undefined ? `${coords.bottom}px` : undefined,
              left: coords.left !== undefined ? `${coords.left}px` : undefined,
              right: coords.right !== undefined ? `${coords.right}px` : undefined,
              minWidth: `${coords.minWidth}px`,
              maxWidth: "calc(100vw - 16px)",
              maxHeight: `${coords.maxHeight}px`,
            }}
          >
            {options.map((opt, idx) => {
              const isSelected = opt.value === value;
              const isHighlighted = idx === activeIndex;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  disabled={opt.disabled}
                  className={`atlas-select-option${isSelected ? " is-selected" : ""}${
                    isHighlighted ? " is-highlighted" : ""
                  }`}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => commitIndex(idx)}
                >
                  <span className="atlas-select-option-main">
                    <span className="atlas-select-option-label">{opt.label}</span>
                    {opt.description && (
                      <span className="atlas-select-option-desc">{opt.description}</span>
                    )}
                  </span>
                  {isSelected && (
                    <svg
                      className="atlas-select-check"
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                  )}
                </button>
              );
            })}
          </div>,
          portalHost
        )
      : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={ariaLabel}
        title={title}
        disabled={disabled}
        data-s={dataS}
        data-status={dataStatus}
        className={`atlas-select-trigger is-${size}${fullWidth ? " is-full" : ""}${
          open ? " is-open" : ""
        }${className ? ` ${className}` : ""}`}
        onClick={() => {
          if (!disabled) setOpen((v) => !v);
        }}
        onKeyDown={(e) => {
          if (disabled) return;
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === " " || e.key === "Enter")) {
            e.preventDefault();
            setOpen(true);
            return;
          }
          if (open) {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              moveFocus(1);
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              moveFocus(-1);
            } else if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              if (activeIndex >= 0) commitIndex(activeIndex);
            }
          }
        }}
      >
        <span className="atlas-select-value">{selectedOption?.label ?? placeholder}</span>
        <svg
          className="atlas-select-chevron"
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {menuEl}
    </>
  );
}
