// The decisions behind showing the views of the 3D model (issue #151), kept free of the browser: the
// name a new one starts with, its line of state, and its place among the rows of the views panel.
import type { View } from "@renderism/core";
import { MAX_VIEW_NAME } from "@renderism/core/view-names";
import { routeOf, type ViewRoute } from "@renderism/core/view-route";

/** The name of a view placed by hand until the user gives it another. */
export const NEW_VIEW_NAME = "New view";

/** The name a view starts with when it is made from a saved view: the same, ended in "…" when it is too long for a view. */
export function nameFromSavedView(savedName: string): string {
  const name = savedName.trim() || "Saved view";
  if (name.length <= MAX_VIEW_NAME) return name;
  // Never ended in half a character.
  return `${name.slice(0, MAX_VIEW_NAME - 1).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…`;
}

/** Where a view's render comes from, as its row says it. */
export const ROUTE_LABELS: Record<ViewRoute, string> = { image: "From an image", model: "From the model" };

/** A model view's one line of state: what holds it, or what it still needs. `detail` says the rest where there is more to say. */
export function modelViewState(view: Pick<View, "holds" | "source">): { state: string; detail?: string } {
  const [hold] = view.holds;
  if (hold) return { state: "File removed", detail: hold.message };
  return { state: view.source?.camera === null ? "Needs a camera" : "No render yet" };
}

/**
 * Every row of the views panel in the shot list's order: those of the uploaded images, which may hold
 * a view whose place in the list has not arrived yet (it comes last), and those of the model views.
 */
export function rowsInOrder<R extends { listId: string | null }>(list: readonly View[], imageRows: readonly R[], modelRow: (view: View) => R): R[] {
  const byListId = new Map(imageRows.map((row) => [row.listId, row]));
  const listed = list.flatMap((view) => {
    const row = routeOf(view) === "model" ? modelRow(view) : byListId.get(view.id);
    return row ? [row] : [];
  });
  const placed = new Set(listed);
  return [...listed, ...imageRows.filter((row) => !placed.has(row))];
}
