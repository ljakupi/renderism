// Which marks a page shows when two pages draw on the same view: its own, or those the server tells of.
import type { MarkInput } from "@renderism/core/drawn-changes";
import { inputOf } from "./marks.ts";

const contentOf = (marks: readonly MarkInput[]) => JSON.stringify(marks.map(inputOf));

/**
 * Follows what the server holds of one view, by the numbers it gives its states of the marks: each save
 * has a higher one than everything stored before it. A page opened at `revision` knows the marks of it.
 */
export function followStored(revision: number) {
  let known = revision;
  return {
    /** This page's marks were stored under this number: what is told of with a lower one was replaced by them. */
    saved(revision: number) {
      known = Math.max(known, revision);
    },
    /**
     * The stored marks, when the page has to show them instead of its own; null when it goes on with
     * its own: they are not stored yet, which wins, or what is told is older than them or says the same.
     */
    takeOver({ revision, stored, shown, unsaved }: { revision: number; stored: readonly MarkInput[]; shown: readonly MarkInput[]; unsaved: boolean }): MarkInput[] | null {
      if (unsaved || revision <= known) return null;
      known = revision;
      return contentOf(stored) === contentOf(shown) ? null : stored.map(inputOf);
    },
  };
}
