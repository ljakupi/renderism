// The decisions of the Look phase, kept pure so they are tested without a browser: the look in one
// line, the renders the look is judged on, and what starting the first renders is said to cost.

/** The longest summary, in characters. */
const SUMMARY_LIMIT = 200;
/** The end of a sentence: its mark, perhaps a closing quote or bracket, and then a space ("1.2 m" is not one). */
const SENTENCE_END = /[.!?]["'’”)\]]?(?=\s)/g;

/**
 * The look in one line: the first sentence or two of the stored look, cut at a sentence end at or
 * under 200 characters. A look of at most 200 characters is returned whole; one whose first
 * sentence alone is longer is cut at a word and ends with an ellipsis. Empty gives "".
 */
export function lookSummary(look: string): string {
  const text = look.trim();
  if (text.length <= SUMMARY_LIMIT) return text;
  let cut = 0;
  for (const match of text.matchAll(SENTENCE_END)) {
    const end = match.index + match[0].length;
    if (end > SUMMARY_LIMIT) break;
    cut = end;
  }
  if (cut > 0) return text.slice(0, cut);
  const space = text.lastIndexOf(" ", SUMMARY_LIMIT);
  return `${text.slice(0, space > 0 ? space : SUMMARY_LIMIT).replace(/[\s,;:]+$/, "")}…`;
}

/**
 * What the first renders are said to cost per view: the assistant's turn and the image together.
 * A round figure, the same the benchmark runner uses (AGENT_USD_PER_VIEW in evals/run-options.ts),
 * until the agent's cost per turn is measured (#27).
 */
export const FIRST_RENDERS_USD_PER_VIEW = 0.6;

type Group = { source: string; versions: readonly { id: string }[]; chosen: { id: string } };

/**
 * The renders the look is judged on: the first views, in the order of the views, that have a
 * render, each with its group and the number of its chosen version (counted from 1, oldest first).
 */
export function rendersToJudge<V extends { relPath: string }, G extends Group>(views: readonly V[], groups: readonly G[], count = 2) {
  const picked: Array<{ view: V; group: G; version: number }> = [];
  for (const view of views) {
    if (picked.length >= count) break;
    const group = groups.find((candidate) => candidate.source === view.relPath);
    if (group) picked.push({ view, group, version: group.versions.findIndex((version) => version.id === group.chosen.id) + 1 });
  }
  return picked;
}
