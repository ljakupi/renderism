// The decisions behind showing the shot list (issue #39), kept pure so they are tested without a
// browser (test/shot-list.test.ts): which groups the views panel, Render and Look show, and the
// order a view's move gives.
import type { InputFile, View, ViewGroup } from "@renderism/core";
import { defaultViewName } from "@renderism/core/view-names";

type Grouped = { group: ViewGroup | null };
type Listed = Grouped & { included: boolean };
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
export const GROUP_LABELS: Record<ViewGroup | "none", string> = { exterior: "Outside", interior: "Inside", none: "Not marked yet" };

/**
 * Whether the included views are both outside and inside ones: then Look and its renders go one
 * group at a time. Views left out do not count (the owner's decision).
 */
export function hasBothGroups(views: readonly Listed[]): boolean {
  const included = views.filter((view) => view.included);
  return included.some((view) => view.group === "exterior") && included.some((view) => view.group === "interior");
}

/**
 * What starting a group's renders in Look covers. `group` is the one chosen with Look's switch, or
 * null without a switch. `unsorted`: with included outside and inside views, the included views still to be marked as
 * one or the other, which must be empty before a run can start (otherwise none). `views`: the
 * included views of the group, or every included view without one, in the list's order.
 */
export function groupRun<V extends Listed>(views: readonly V[], group: ViewGroup | null): { views: V[]; unsorted: V[] } {
  const unsorted = hasBothGroups(views) ? views.filter((view) => view.included && view.group === null) : [];
  const covered = views.filter((view) => view.included && (group === null || view.group === group));
  return { views: covered, unsorted };
}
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
 * The name a view is shown under: its name in the shot list, as stored; for a view whose place in
 * the list has not arrived yet, the name the list will give it (never the file name with its extension).
 */
export function viewName(file: Pick<InputFile, "filename">, listed?: Pick<View, "name"> | null): string {
  return listed?.name ?? defaultViewName(file.filename);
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
