// How a view's name becomes part of a file name: used by Deliver's downloads in the browser and by
// the zip of "Download all" on the server, so both name a view the same way. No Node imports, so
// the browser can load it ("@renderism/render/file-names").

/**
 * The most bytes (UTF-8) of a view's name kept in a file name. File systems allow 255 bytes; this
 * leaves room for a number and the version: 200 Latin letters, or 66 Japanese characters.
 */
const MAX_NAME_BYTES = 200;
/** The name of a file whose view has no usable characters in its name. */
export const FALLBACK_FILE_WORDS = "view";

const bytes = (text: string) => new TextEncoder().encode(text).length;

/** As much of `word` as fits in `limit` bytes, cut between characters, never inside one. */
function cut(word: string, limit: number): string {
  let kept = "";
  for (const character of word) {
    if (bytes(kept + character) > limit) break;
    kept += character;
  }
  return kept;
}

/**
 * A view's name as the start of a file name: lower case, letters (with their marks) and digits of
 * any script joined by single hyphens, never empty. Accents are dropped from Latin letters only
 * ("Süd" gives "sud"); the marks of other scripts are part of their letters and stay. Characters a
 * file system refuses are not letters or digits, so none survive.
 */
export function fileWords(title: string): string {
  const words = title
    .normalize("NFKD")
    .replace(/(\p{Script=Latin})\p{M}+/gu, "$1")
    .normalize("NFC")
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter((word) => /[\p{L}\p{N}]/u.test(word));
  let name = "";
  for (const word of words) {
    const next = name ? `${name}-${word}` : word;
    if (bytes(next) > MAX_NAME_BYTES) break;
    name = next;
  }
  return name || cut(words[0] ?? "", MAX_NAME_BYTES) || FALLBACK_FILE_WORDS;
}
