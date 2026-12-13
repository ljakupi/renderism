const cx = (...parts: Array<string | undefined>) => parts.filter(Boolean).join(" ");

/**
 * The mark: an R made of the three strokes of drafting. A straight stem (the ruler), a half-round
 * bowl (the compass) and a diagonal leg (the set square), on a blueprint tile.
 */
export function Mark({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" className={className} aria-hidden>
      <rect width="32" height="32" rx="8" fill="var(--color-accent)" />
      <rect x="9" y="7.5" width="5" height="17" fill="white" />
      <path d="M14 7.5h3.25a4.75 4.75 0 0 1 0 9.5H14z" fill="white" />
      <path d="M14.75 17h5.25l4.5 7.5h-5.25z" fill="var(--color-trace)" />
    </svg>
  );
}

/** The name, always in capitals, in the widest and heaviest cut of the typeface. */
export function Wordmark({ className }: { className?: string }) {
  return <span className={cx("wordmark text-accent", className)}>RENDERISM</span>;
}

export function Logo({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-2.5", className)}>
      <Mark size={size} />
      <Wordmark className="text-[15px]" />
    </span>
  );
}
