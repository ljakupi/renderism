// The decisions behind showing the shot list (issue #39), kept pure so they are tested without a
// browser (test/shot-list.test.ts): which groups the views panel, Render and Look show, and the
// order a view's move gives.
import type { InputFile, View, ViewGroup } from "@renderism/core";

type Grouped = { group: ViewGroup | null };
export type ViewGroupEntry<V> = { group: ViewGroup | null; views: V[] };

/** The groups in the order they are shown: outside, inside, then views nobody has sorted yet. */
const GROUP_ORDER: readonly (ViewGroup | null)[] = ["exterior", "interior", null];

/**
 * The groups to show: one per group that has at least one view, exterior before interior, then the
 * views not sorted yet; each group's views in the list's order. A view left out stays in its group.
 */
export function viewGroups<V extends Grouped>(views: readonly V[]): ViewGroupEntry<V>[] {
  return GROUP_ORDER.map((group) => ({ group, views: views.filter((view) => view.group === group) })).filter((entry) => entry.views.length > 0);
}

/** A group's heading, for a project that shows more than one group. */
export const GROUP_LABELS: Record<ViewGroup | "none", string> = { exterior: "Outside", interior: "Inside", none: "Not sorted yet" };
export const groupLabel = (group: ViewGroup | null) => GROUP_LABELS[group ?? "none"];

/**
 * The whole list's new order (view ids) after moving one view a place up (-1) or down (+1) among
 * the views of its own group, as the groups are shown. Null when it cannot move that way.
 */
export function movedOrder<V extends Grouped & { id: string }>(views: readonly V[], viewId: string, step: -1 | 1): string[] | null {
  const shown = viewGroups(views).flatMap((entry) => entry.views);
  const from = shown.findIndex((view) => view.id === viewId);
  const view = shown[from];
  const neighbour = shown[from + step];
  if (!view || !neighbour || neighbour.group !== view.group) return null;
  const order = shown.map((candidate) => candidate.id);
  order[from] = neighbour.id;
  order[from + step] = view.id;
  return order;
}

/**
 * The project's views of the design as files, in the shot list's order. A view uploaded a moment
 * ago, whose place in the list has not arrived yet, comes last.
 */
export function orderedUploads(inputs: readonly InputFile[], list: readonly View[]): InputFile[] {
  const snapshots = inputs.filter((input) => input.kind === "snapshot");
  const byId = new Map(snapshots.map((input) => [input.id, input]));
  const listed = list.flatMap((view) => {
    const input = view.inputId === null ? undefined : byId.get(view.inputId);
    return input ? [input] : [];
  });
  const inList = new Set(listed.map((input) => input.id));
  return [...listed, ...snapshots.filter((input) => !inList.has(input.id))];
}
