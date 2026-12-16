// Issue #114 (W24 · Draw on an uploaded view): the contract of the marks and of the list made from
// them, for the tests of every package. All of it is exported by @renderism/core.
//
//   Mark: one thing drawn on a view. `points` are fractions of the view's width and height as it is
//   displayed, origin at the top left: a line has two or more (freehand, in the order drawn), a loop
//   three or more (closed), a box two opposite corners, a point one. `kind` is what the user means by
//   it. The page gives a mark its id (letters, digits, "-" and "_", up to 64), so it can be saved again.
//
//   setViewMarks(viewId, marks): Mark[]   replaces the marks of one view with this list, all or nothing,
//     and emits { type: "marks.updated", marks } with all marks of the project. A mark is added, changed
//     or deleted, and any of it undone, by saving the view's list as it is then. Refused with a sentence.
//   listMarks(projectId): Mark[]          views in the order of the shot list, each view's in its own order.
//   MAX_MARK_POINTS, MAX_MARK_NOTE (characters), MAX_VIEW_MARKS: the limits.
//
//   The list of requested changes, one per project, made from the marks:
//   setRequestedChanges(projectId, changes: ChangeInput[]): RequestedChanges   replaces it; not confirmed.
//     Every mark of the project must be in a change, and the marks of one change mean the same thing
//     (add, remove or change). `alsoIn` is where else the change is seen: `view` is the view's file.
//   requestedChanges(projectId): RequestedChanges | null     null when the project has no marks, or no list yet.
//     A change's `places` hold its marks (their view, shape and points) and everything in `alsoIn`.
//   confirmRequestedChanges(listId): RequestedChanges        the user's yes to exactly that list; refused
//     when the list was replaced or the marks have changed since it was made.
//     The yes is to the list made from exactly these marks: while a mark was added, changed or deleted
//     since, it does not hold. With every mark back as it was (undone), and the same list, it holds again.
//   viewsToRenderAgain(projectId): View[]   the included views whose render (chosenRender) was made with
//     other requested changes than the marks and the list ask for now, in the order of the shot list. A
//     mark that was changed or deleted counts in every view its change was placed in, at once, also
//     before there is a new list; a new mark in the view it is drawn on.
import type { View } from "../../src/index.ts";

export type Point = [number, number];
export type Shape = "line" | "loop" | "box" | "point";
export type ChangeKind = "add" | "remove" | "change";
export type MarkInput = { id: string; shape: Shape; kind: ChangeKind; points: Point[]; note: string };
export type Mark = MarkInput & { projectId: string; viewId: string };
export type Place = { view: string; shape: Shape; points: Point[] };
export type ChangeInput = { marks: string[]; what: string; alsoIn?: Place[] };
export type RequestedChange = { id: string; kind: ChangeKind; what: string; marks: string[]; places: Place[] };
export type RequestedChanges = { id: string; confirmed: boolean; changes: RequestedChange[] };
export type MarksApi = {
  MAX_MARK_POINTS: number; MAX_MARK_NOTE: number; MAX_VIEW_MARKS: number;
  setViewMarks(viewId: string, marks: MarkInput[]): Mark[];
  listMarks(projectId: string): Mark[];
  setRequestedChanges(projectId: string, changes: ChangeInput[]): RequestedChanges;
  requestedChanges(projectId: string): RequestedChanges | null;
  confirmRequestedChanges(listId: string): RequestedChanges;
  viewsToRenderAgain(projectId: string): View[];
};

/** The functions of @renderism/core this issue adds, typed here so that the tests load before they exist. */
export const marksOf = (core: object) => core as unknown as MarksApi;

/** A mark as the page sends it. */
export const mark = (id: string, shape: Shape, points: Point[], rest: Partial<MarkInput> = {}): MarkInput => ({ id, shape, kind: "add", points, note: "", ...rest });
/** What the page sends of a stored mark. */
export const drawn = ({ id, shape, kind, points, note }: Mark): MarkInput => ({ id, shape, kind, points, note });

/** Whether a text names a position, given as a fraction, in per cent or as that fraction. */
export function names(text: string, fraction: number): boolean {
  const percent = Math.round(fraction * 100);
  return new RegExp(`(?<![\\d.])(?:${percent}(?:\\.0+)?\\s*%|0?\\.${String(percent).padStart(2, "0")}0*(?!\\d))`).test(text);
}
