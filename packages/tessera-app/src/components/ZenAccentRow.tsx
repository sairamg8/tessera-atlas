import type { CardAccent, TesseraItem } from "@tessera/core";

interface Props {
  draft: TesseraItem;
  patchDraft: (patch: Partial<TesseraItem>) => void;
}

export function ZenAccentRow({ draft, patchDraft }: Props) {
  return (
    <div className="zen-accent-row">
      <span className="zen-accent-label">Accent:</span>
      <div className="zen-accent-swatches" role="radiogroup" aria-label="Card accent color">
        {(["default", "amber", "emerald", "sky", "rose", "violet"] as CardAccent[]).map((acc) => {
          const selected = draft.accent === acc;
          const dotBg =
            acc === "default"
              ? "var(--text-muted)"
              : `var(--${acc === "amber" ? "spark" : acc === "emerald" ? "crystal" : acc === "sky" ? "active" : acc})`;
          return (
            <button
              key={acc}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={`Set accent color to ${acc}`}
              title={`Accent: ${acc}`}
              className={`zen-accent-swatch${selected ? " active" : ""}`}
              onClick={() => patchDraft({ accent: acc })}
            >
              <span className="zen-accent-dot" style={{ background: dotBg }} />
            </button>
          );
        })}
      </div>
    </div>
  );
}
