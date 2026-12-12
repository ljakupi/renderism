/**
 * The brand's illustration style, drawn once: an elevation in graphite line, blueprint fill for
 * glass and solid mass, construction lines that run past the corners, and dimension lines with
 * their figures. One canary box shows how a marked region and its note look.
 */
export function ElevationDrawing({ className }: { className?: string }) {
  const pencil = { stroke: "var(--color-ink)", strokeWidth: 1, fill: "none" } as const;
  const outline = { stroke: "var(--color-ink)", strokeWidth: 1 } as const;
  const construction = { stroke: "var(--color-concrete)", strokeWidth: 0.75, strokeDasharray: "5 4", fill: "none" } as const;
  const dimension = { stroke: "var(--color-ink-soft)", strokeWidth: 0.75, fill: "none" } as const;
  const figure = { fill: "var(--color-ink-soft)", fontSize: 11, textAnchor: "middle" } as const;
  return (
    <svg viewBox="0 0 640 400" className={className} role="img" aria-label="Line drawing of a two-storey house, front elevation, with dimension lines">
      {/* Construction lines */}
      <path d="M40 300H620M120 60V352M520 60V352M60 120H600M60 210H600" {...construction} />

      {/* Ground floor: glass front between two walls */}
      <rect x="120" y="210" width="400" height="90" fill="var(--color-surface)" {...outline} />
      <rect x="170" y="222" width="220" height="78" fill="var(--color-accent)" fillOpacity="0.14" stroke="var(--color-accent)" strokeWidth="1" />
      <path d="M225 222V300M280 222V300M335 222V300" stroke="var(--color-accent)" strokeWidth="1" />
      <rect x="430" y="236" width="44" height="64" {...pencil} />

      {/* Upper floor: a solid blueprint volume that overhangs to the left */}
      <rect x="80" y="120" width="330" height="90" fill="var(--color-accent)" />
      <rect x="110" y="146" width="120" height="40" fill="var(--color-surface)" fillOpacity="0.92" />
      <path d="M170 146V186" stroke="var(--color-accent)" strokeWidth="1" />
      <rect x="410" y="150" width="110" height="60" fill="var(--color-surface)" {...outline} />
      <path d="M410 150H520" stroke="var(--color-ink)" strokeWidth="2" />

      {/* Steps, ground line, a tree and a figure for scale */}
      <path d="M520 300h36v-10h-12v-10h-12v-10h-12" {...pencil} />
      <path d="M30 300H630" stroke="var(--color-ink)" strokeWidth="1.5" />
      <path d="M580 300V232" {...pencil} />
      <circle cx="580" cy="208" r="30" fill="var(--color-surface)" fillOpacity="0.6" {...outline} />
      <circle cx="96" cy="262" r="5" {...pencil} />
      <path d="M96 267v20M96 287l-5 13M96 287l5 13M96 273l-7 9M96 273l7 9" {...pencil} />

      {/* Dimension lines: ticks at each end, the figure above the line */}
      <path d="M120 366H520M120 360v12M520 360v12M116 370l8-8M516 370l8-8" {...dimension} />
      <text x="320" y="360" className="figures" {...figure}>12 400</text>
      <path d="M48 120V300M42 120h12M42 300h12M44 124l8-8M44 304l8-8" {...dimension} />
      <text x="36" y="214" className="figures" {...figure} transform="rotate(-90 36 214)">6 200</text>

      {/* A marked region with its note */}
      <rect x="270" y="214" width="130" height="92" fill="var(--color-trace)" fillOpacity="0.35" stroke="var(--color-ink)" strokeWidth="1" strokeDasharray="3 3" />
      <rect x="290" y="312" width="150" height="24" rx="6" fill="var(--color-trace-soft)" stroke="var(--color-trace-line)" />
      <text x="365" y="328" fill="var(--color-ink)" fontSize="11.5" textAnchor="middle">Warmer light inside</text>
    </svg>
  );
}
