// The decisions of the Look phase, kept pure so they are tested without a browser: the look in one
// line, the renders the look is judged on, and what starting the first renders is said to cost.
import { AGENT_USD_PER_VIEW } from "@renderism/core/estimates";

/** The longest summary, in characters. */
const SUMMARY_LIMIT = 200;
/** The end of a sentence: its mark, perhaps a closing quote or bracket, and then a space ("1.2 m" is not one). */
const SENTENCE_END = /[.!?]["'’”)\]]?(?=\s)/g;
/** Abbreviations whose full stop ends no sentence ("e.g. warm brick", "approx. as planned"). */
const ABBREVIATION = /(?:^|[\s(])(?:e\.g|i\.e|approx|incl|ca|cf|vs)\.$/i;

/**
 * The look in one line: the first sentence or two of the stored look, cut at a sentence end at or
 * under 200 characters. A look of at most 200 characters is returned whole; one with no sentence
 * end early enough is cut between words and ends with an ellipsis. Empty gives "".
 */
export function lookSummary(look: string): string {
  const text = look.trim();
  if (text.length <= SUMMARY_LIMIT) return text;
  let cut = 0;
  for (const match of text.matchAll(SENTENCE_END)) {
    const end = match.index + match[0].length;
    if (end > SUMMARY_LIMIT) break;
    if (!ABBREVIATION.test(text.slice(0, end))) cut = end;
  }
  if (cut > 0) return text.slice(0, cut);
  return `${cutBetweenWords(text, SUMMARY_LIMIT).replace(/[\s,;:]+$/, "")}…`;
}

/** The start of `text`, at most `limit` characters, ending where a space or a line break follows. */
function cutBetweenWords(text: string, limit: number): string {
  for (let end = limit; end > 0; end--) {
    if (/\s/.test(text.charAt(end))) return text.slice(0, end);
  }
  return text.slice(0, limit);
}

/** What the first renders are said to cost per view: the assistant's turn and the image together. */
export const FIRST_RENDERS_USD_PER_VIEW = AGENT_USD_PER_VIEW;

type Group = { source: string; versions: readonly { id: string }[]; chosen: { id: string } };

/** A view with a render, its renders and the number of its chosen version. */
export type RenderedView<V, G> = { view: V; group: G; version: number };

/**
 * The renders the look is judged on: the first views, in the order of the views, that have a
 * render, each with its group and the number of its chosen version (counted from 1, oldest first).
 * Renders of a view that is no longer a view are not among them.
 */
export function rendersToJudge<V extends { relPath: string }, G extends Group>(views: readonly V[], groups: readonly G[], count = 2): RenderedView<V, G>[] {
  const picked: RenderedView<V, G>[] = [];
  for (const view of views) {
    if (picked.length >= count) break;
    const group = groups.find((candidate) => candidate.source === view.relPath);
    if (group) picked.push({ view, group, version: group.versions.findIndex((version) => version.id === group.chosen.id) + 1 });
  }
  return picked;
}
