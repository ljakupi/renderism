// The keys of a vertical toolbar. It is one tab stop; these keys move between its tools.

/**
 * The index a key moves to from the tool at `current` of `count` tools, going round at the ends, or
 * null when the key is not the toolbar's.
 */
export function toolbarMove(key: string, current: number, count: number): number | null {
  switch (key) {
    case "ArrowDown": return (current + 1) % count;
    case "ArrowUp": return (current - 1 + count) % count;
    case "Home": return 0;
    case "End": return count - 1;
    default: return null;
  }
}
