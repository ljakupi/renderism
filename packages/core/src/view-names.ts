// The names views start with, kept apart from the database so the web app's browser code can use
// them too (imported as "@renderism/core/view-names").

/** The longest name a view may have, in characters. */
export const MAX_VIEW_NAME = 120;

/**
 * The name a view starts with: its file's name without the extension, hyphens and underscores read
 * as spaces, the first letter a capital ("street-side.jpg" is "Street side").
 */
export function defaultViewName(filename: string): string {
  const words = filename.replace(/\.[^.]+$/, "").replace(/[\s_-]+/g, " ").trim() || "View";
  const [first = "", ...rest] = Array.from(words);
  // Kept whole characters at a time, within the length the name's schema counts (UTF-16 units).
  let name = first.toUpperCase();
  for (const character of rest) {
    if (name.length + character.length > MAX_VIEW_NAME) break;
    name += character;
  }
  return name.slice(0, MAX_VIEW_NAME).trim();
}
