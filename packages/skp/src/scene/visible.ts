// Which parts of a scene a view shows.
import type { Occurrence, Scene } from "@renderism/scene";

/**
 * The occurrences that are not hidden: in the model itself and, when a view is given, in that view. What is
 * hidden, or on a tag that is off, hides everything in it.
 */
export function visibleOccurrences(occurrences: Occurrence[], view?: Scene["views"][number]): Occurrence[] {
  const layers = new Set(view?.hiddenLayers);
  const hidden = new Set(view?.hiddenOccurrences);
  const shown: boolean[] = [];
  for (const { id, parent, layer, hidden: always } of occurrences) {
    shown.push((parent === null || shown[parent] === true) && !always && !hidden.has(id) && !(layer !== null && layers.has(layer)));
  }
  return occurrences.filter((_, i) => shown[i]);
}
