import { useId } from "react";

interface AtlasLogoProps {
  size?: number;
  className?: string;
}

/**
 * Smooth vector Dr. Manhattan hydrogen-atom symbol used as the unified
 * cross-app & cross-device brand mark for Tessera Atlas.
 */
export function AtlasLogo({ size = 24, className }: AtlasLogoProps) {
  const uid = useId().replace(/:/g, "");
  const gradId = `atlas-logo-bg-${uid}`;
  const maskId = `atlas-logo-orbit-mask-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 128 128"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <radialGradient id={gradId} cx="38%" cy="32%" r="72%">
          <stop offset="0%" stopColor="#3B90EB" />
          <stop offset="58%" stopColor="#2674D0" />
          <stop offset="100%" stopColor="#1B5AB4" />
        </radialGradient>
        <mask id={maskId}>
          <rect width="128" height="128" fill="#ffffff" />
          <circle cx="76.65" cy="29.23" r="6.45" fill="#000000" />
        </mask>
      </defs>
      <circle cx="64" cy="64" r="59" fill={`url(#${gradId})`} />
      <circle
        cx="64"
        cy="64"
        r="58.2"
        stroke="#7EC0FF"
        strokeOpacity="0.28"
        strokeWidth="1.6"
      />
      <circle
        cx="64"
        cy="64"
        r="37"
        stroke="#0B1018"
        strokeWidth="3.6"
        mask={`url(#${maskId})`}
      />
      <circle cx="76.65" cy="29.23" r="5.2" fill="#0B1018" />
      <circle cx="64" cy="64" r="15.5" fill="#0B1018" />
    </svg>
  );
}
