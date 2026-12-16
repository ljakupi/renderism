// What a user draws on a view (marks), the list of requested changes the assistant makes from the
// marks, and which renders were made without what is asked for now (issue #114). Kept free of Node
// imports so the browser can use it. Storing them is in marks.ts.
import { chosenRender } from "./chosen-render.ts";
import type { Artifact } from "./types.ts";

/** The most points one line or loop may have; the page simplifies a longer stroke before it saves it. */
export const MAX_MARK_POINTS = 100;
/** The longest note on a mark, in characters. */
export const MAX_MARK_NOTE = 500;
/** The most marks one view may have. */
export const MAX_VIEW_MARKS = 40;

/** A place in a view, as fractions of its displayed width and height, from the top left. */
export type Point = [number, number];

/** A line has two or more points, a loop three or more (closed), a box two opposite corners, a point one. */
export const MARK_SHAPES = ["line", "loop", "box", "point"] as const;
export type Shape = (typeof MARK_SHAPES)[number];

/** What the user means by a mark. */
export const CHANGE_KINDS = ["add", "remove", "change"] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];

/** A mark as the page saves it. The page gives it its id. */
export type MarkInput = { id: string; shape: Shape; kind: ChangeKind; points: Point[]; note: string };
export type Mark = MarkInput & { projectId: string; viewId: string };

/** Where a change is seen: `view` is the view's file. */
export type Place = { view: string; shape: Shape; points: Point[] };
/** One thing to add, remove or change, made from one or more marks. */
export type RequestedChange = {
  id: string;
  kind: ChangeKind;
  /** What it is, in plain words: material and size included. */
  what: string;
  /** The ids of the marks it was made from. */
  marks: string[];
  places: Place[];
  /** Each of those marks as it was when the list was made, by its id (`markContent`): tells whether it has changed since. */
  drawnAs: Record<string, string>;
};
/** The list for a project. `confirmed` is the user's yes to exactly this list, made from the marks as they are. */
export type RequestedChanges = { id: string; confirmed: boolean; changes: RequestedChange[] };

/** Everything that makes a mark what it is, as one text: two marks that say the same give the same text. */
export const markContent = ({ viewId, shape, kind, points, note }: Mark): string => JSON.stringify([viewId, shape, kind, points, note]);

/** The changes that are seen in one view, each with its places in that view only. */
export function changesIn(changes: readonly RequestedChange[], view: string): RequestedChange[] {
  return changes.map((change) => ({ ...change, places: change.places.filter((place) => place.view === view) })).filter(({ places }) => places.length > 0);
}

/** Whether a list was made from the marks as they are now: each of them, unchanged, and no other. */
export function madeFrom(changes: readonly RequestedChange[], marks: readonly Mark[]): boolean {
  const drawn = new Map(changes.flatMap(({ drawnAs }) => Object.entries(drawnAs)));
  return drawn.size === marks.length && marks.every((mark) => drawn.get(mark.id) === markContent(mark));
}

/** A change a render was made with, as far as it is compared: read from the render's record, which is not checked further. */
type MadeWith = { kind?: unknown; what?: unknown; places?: unknown; drawnAs: object };

const isMadeWith = (value: unknown): value is MadeWith =>
  typeof value === "object" && value !== null && "drawnAs" in value && typeof value.drawnAs === "object" && value.drawnAs !== null;

/** The requested changes a render was made with (`meta.changes`); none for a render made without, or before there were any. */
const madeWith = ({ meta }: Pick<Artifact, "meta">): MadeWith[] => (Array.isArray(meta.changes) ? meta.changes.filter(isMadeWith) : []);

const contentOf = ({ kind, what, places, drawnAs }: MadeWith): string =>
  JSON.stringify([kind, what, places, Object.entries(drawnAs).sort(([a], [b]) => (a < b ? -1 : 1))]);

type Asked = { marks: readonly Mark[]; list: RequestedChanges | null };

/**
 * Whether a view's render was made with other changes than are asked for now. A mark that changed or
 * is gone counts wherever its change was placed, also before there is a new list; a mark that is in
 * no list yet counts in the view it is drawn on.
 */
function madeWithOtherChanges(render: Pick<Artifact, "meta">, view: { id: string; relPath: string }, { marks, list }: Asked): boolean {
  const made = madeWith(render);
  const now = new Map(marks.map((mark) => [mark.id, markContent(mark)]));
  const usedMarks = new Map(made.flatMap(({ drawnAs }) => Object.entries(drawnAs)));
  if ([...usedMarks].some(([id, content]) => now.get(id) !== content)) return true;
  if (marks.some((mark) => mark.viewId === view.id && !usedMarks.has(mark.id))) return true;
  if (!list) return false;
  // What the list asks for here; a change whose marks were all deleted is not asked for any more.
  const asked = changesIn(list.changes, view.relPath).filter((change) => change.marks.some((id) => now.has(id)));
  const [before, after] = [new Set(made.map(contentOf)), new Set(asked.map(contentOf))];
  return before.size !== after.size || [...before].some((content) => !after.has(content));
}

/** The included views whose render was made with other changes than are asked for now, in the order given. `renders` are newest first. */
export function renderAgain<V extends { id: string; relPath: string; included: boolean }>(
  views: readonly V[], renders: readonly Pick<Artifact, "kind" | "meta">[], asked: Asked,
): V[] {
  return views.filter((view) => {
    if (!view.included) return false;
    const render = chosenRender(renders.filter(({ kind, meta }) => kind === "render" && meta.source === view.relPath));
    return render !== undefined && madeWithOtherChanges(render, view, asked);
  });
}
