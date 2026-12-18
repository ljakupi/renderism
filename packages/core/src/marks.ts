// The marks a user draws on the views of a project, and the one list of requested changes made from
// them (issue #114). Marks belong to a view and are stored here, never in the uploaded file.
import { eq } from "drizzle-orm";
import { z } from "zod";
import { listArtifactsOfKind } from "./artifacts.ts";
import { db, schema } from "./db/client.ts";
import {
  CHANGE_KINDS, madeFrom, MARK_SHAPES, markContent, MAX_MARK_NOTE, MAX_MARK_POINTS, MAX_VIEW_MARKS, renderAgain,
  type Mark, type MarkInput, type RequestedChange, type RequestedChanges, type Shape,
} from "./drawn-changes.ts";
import { emitEvent } from "./events.ts";
import { FailureWithReason } from "./failures.ts";
import { newId } from "./ids.ts";
import { getView, listImageViews, listViews, type View } from "./views.ts";

/** Marks that were refused, with the reason in a sentence. */
export class MarksError extends Error {}

const OUTSIDE = "A mark has to lie inside the picture.";
const fraction = z.number({ error: OUTSIDE }).min(0, OUTSIDE).max(1, OUTSIDE);
const points = z.array(z.tuple([fraction, fraction], { error: OUTSIDE }), { error: OUTSIDE });
const shape = z.enum(MARK_SHAPES, { error: "A mark is a line, a loop, a box or a point." });
const kind = z.enum(CHANGE_KINDS, { error: "A mark means add, remove or change." });

/** How many points each shape has, at least and at most, and what is said when it has another number. */
const POINT_COUNTS: Record<Shape, { least: number; most: number; refusal: string }> = {
  line: { least: 2, most: MAX_MARK_POINTS, refusal: `A line has between 2 and ${MAX_MARK_POINTS} points.` },
  loop: { least: 3, most: MAX_MARK_POINTS, refusal: `A loop has between 3 and ${MAX_MARK_POINTS} points.` },
  box: { least: 2, most: 2, refusal: "A box has two opposite corners." },
  point: { least: 1, most: 1, refusal: "A point is in one place." },
};

/** Refuses a shape that has too few or too many points. */
const rightNumberOfPoints: z.core.CheckFn<{ shape: Shape; points: unknown[] }> = ({ value, issues }) => {
  const { least, most, refusal } = POINT_COUNTS[value.shape];
  if (value.points.length < least || value.points.length > most) issues.push({ code: "custom", message: refusal, input: value.points });
};

const BAD_ID = "A mark came without a usable id, so it was not saved.";
const markInput = z.object({
  id: z.string({ error: BAD_ID }).regex(/^[\w-]{1,64}$/, BAD_ID),
  shape, kind, points,
  note: z.string({ error: "The note on a mark has to be text." }).max(MAX_MARK_NOTE, `A note on a mark can be at most ${MAX_MARK_NOTE} characters long.`),
}, { error: "That mark could not be read, so it was not saved." }).check(rightNumberOfPoints);
const viewMarks = z.array(markInput, { error: "The marks could not be read, so they were not saved." })
  .max(MAX_VIEW_MARKS, `A view can have at most ${MAX_VIEW_MARKS} marks. Delete one to add another.`);

/** Marks from outside, checked; refused with a sentence when they are not valid. */
export function parseMarks(value: unknown): MarkInput[] {
  const parsed = viewMarks.safeParse(value);
  if (!parsed.success) throw new MarksError(parsed.error.issues[0]?.message ?? "Those marks are not valid.");
  if (new Set(parsed.data.map(({ id }) => id)).size !== parsed.data.length) throw new MarksError("Two marks have the same id, so they were not saved.");
  return parsed.data;
}

const storedPoints = z.array(z.tuple([z.number(), z.number()]));
const fromRow = ({ position: _position, ...row }: typeof schema.marks.$inferSelect): Mark => ({
  ...row, shape: shape.parse(row.shape), kind: kind.parse(row.kind), points: storedPoints.parse(JSON.parse(row.points)),
});

/** Every mark of a project: the views in the order of the shot list, and each view's marks in the order they were saved. */
export function listMarks(projectId: string): Mark[] {
  const views = listViews(projectId);
  const marks = db().select().from(schema.marks).where(eq(schema.marks.projectId, projectId)).orderBy(schema.marks.position).all().map(fromRow);
  return marks.length ? views.flatMap((view) => marks.filter((mark) => mark.viewId === view.id)) : [];
}

// One count per process, also across Next.js dev reloads. It starts at the clock, so that it is higher
// than before after a restart, which an open page survives.
const shared: typeof globalThis & { __renderismMarksRevision?: number } = globalThis;

/** The number of the marks as they are stored now. Every save gives them a higher one, so a page can tell which of two states is newer. */
export const marksRevision = (): number => (shared.__renderismMarksRevision ??= Date.now());

/** Tell open pages every mark of the project, and the list made from them. */
const announce = (projectId: string) =>
  emitEvent(projectId, { type: "marks.updated", marks: listMarks(projectId), requestedChanges: requestedChanges(projectId), revision: marksRevision() });

/** Replace the marks of one view with these, all or nothing. */
export function setViewMarks(viewId: string, input: readonly MarkInput[]): Mark[] {
  const marks = parseMarks(input);
  const view = getView(viewId);
  if (!view) throw new MarksError("That view was not found in the project.");
  const { projectId } = view;
  db().transaction((tx) => {
    tx.delete(schema.marks).where(eq(schema.marks.viewId, viewId)).run();
    const elsewhere = new Set(tx.select({ id: schema.marks.id }).from(schema.marks).where(eq(schema.marks.projectId, projectId)).all().map(({ id }) => id));
    if (marks.some(({ id }) => elsewhere.has(id))) throw new MarksError("One of these marks belongs to another view, so they were not saved.");
    marks.forEach((mark, position) => tx.insert(schema.marks).values({ ...mark, projectId, viewId, position, points: JSON.stringify(mark.points) }).run());
  }, { behavior: "immediate" });
  shared.__renderismMarksRevision = marksRevision() + 1;
  announce(projectId);
  return marks.map((mark) => ({ ...mark, projectId, viewId }));
}

// --- The list of requested changes ---------------------------------------------------------------

/** The longest description of one change, in characters: it is a line of the render's request. */
export const MAX_CHANGE_WORDS = 300;
const MAX_CHANGES = 200;
const MAX_OTHER_PLACES = 100;

const place = z.object({ view: z.string(), shape, points }).check(rightNumberOfPoints);
const changeInput = z.object({
  marks: z.array(z.string()).min(1, "Every change needs at least one mark it was made from."),
  // One line: each change is a line of the request.
  what: z.string().transform((value) => value.replace(/\s+/g, " ").trim()).pipe(
    z.string().min(1, "Every change needs words for what it is: `what` cannot be empty.").max(MAX_CHANGE_WORDS, `\`what\` can be at most ${MAX_CHANGE_WORDS} characters long.`),
  ),
  /** Where else the change is seen, besides its marks. */
  alsoIn: z.array(place).max(MAX_OTHER_PLACES, `A change can have at most ${MAX_OTHER_PLACES} places besides its marks.`).default([]),
});
export type ChangeInput = z.input<typeof changeInput>;
const changeInputs = z.array(changeInput).max(MAX_CHANGES, `A list can have at most ${MAX_CHANGES} changes.`);

/** The changes as they are stored: with the list, and on a render (`meta.changes`) those it was made with. */
export const storedChanges = z.array(z.object({
  id: z.string(), kind, what: z.string(), marks: z.array(z.string()),
  places: z.array(z.object({ view: z.string(), shape, points: storedPoints })), drawnAs: z.record(z.string(), z.string()),
}));

/** A list that cannot be used: the assistant reads what is wrong with it, the user that it has to be made again. */
const refused = (message: string) => new FailureWithReason(message, "The list of changes did not fit what you drew. The assistant has to make it again.");

function toChange({ marks: ids, what, alsoIn }: z.output<typeof changeInput>, marks: ReadonlyMap<string, Mark>, files: ReadonlyMap<string, string>): RequestedChange {
  const drawn = [...new Set(ids)].map((id) => {
    const mark = marks.get(id);
    if (!mark) throw refused(`There is no mark ${id} in this project. Its marks: ${[...marks.keys()].join(", ") || "none"}.`);
    return mark;
  });
  const [first] = drawn;
  if (!first || drawn.some((mark) => mark.kind !== first.kind)) {
    throw refused(`The marks ${ids.join(", ")} do not mean the same (add, remove or change), so they cannot be one change. Make a change for each meaning.`);
  }
  const known = new Set(files.values());
  for (const { view } of alsoIn) {
    if (!known.has(view)) throw refused(`${view} is not a view of this project. Give the view's file exactly as the shot list in <project_state> gives it.`);
  }
  const places = [...drawn.map((mark) => ({ view: files.get(mark.viewId) ?? "", shape: mark.shape, points: mark.points })), ...alsoIn];
  return { id: newId(), kind: first.kind, what, marks: drawn.map(({ id }) => id), places, drawnAs: Object.fromEntries(drawn.map((mark) => [mark.id, markContent(mark)])) };
}

/** Replace the project's list of requested changes. Every mark has to be in it; the new list is not confirmed. */
export function setRequestedChanges(projectId: string, input: readonly ChangeInput[]): RequestedChanges {
  const parsed = changeInputs.safeParse(input);
  if (!parsed.success) throw refused(parsed.error.issues[0]?.message ?? "That list of changes is not valid.");
  const marks = new Map(listMarks(projectId).map((mark) => [mark.id, mark]));
  const files = new Map(listImageViews(projectId).map((view) => [view.id, view.relPath]));
  const changes = parsed.data.map((change) => toChange(change, marks, files));
  const listed = new Set(changes.flatMap((change) => change.marks));
  const left = [...marks.values()].filter(({ id }) => !listed.has(id));
  if (left.length) {
    throw refused(`Every mark has to be in the list, and these are not: ${left.map(({ id, note }) => (note ? `${id} ("${note}")` : id)).join(", ")}.`);
  }
  const list = { id: newId(), changes: JSON.stringify(changes), confirmed: false };
  db().insert(schema.requestedChanges).values({ projectId, ...list }).onConflictDoUpdate({ target: schema.requestedChanges.projectId, set: list }).run();
  announce(projectId);
  return { id: list.id, confirmed: false, changes };
}

type StoredList = RequestedChanges & { projectId: string; current: boolean };

function readList(row: typeof schema.requestedChanges.$inferSelect | undefined): StoredList | null {
  if (!row) return null;
  const marks = listMarks(row.projectId);
  if (!marks.length) return null;
  const changes = storedChanges.parse(JSON.parse(row.changes));
  const current = madeFrom(changes, marks);
  return { id: row.id, projectId: row.projectId, changes, current, confirmed: row.confirmed && current };
}

const publicList = ({ id, confirmed, changes }: StoredList): RequestedChanges => ({ id, confirmed, changes });

/** The project's list; null when it has no marks, or no list yet. It counts as confirmed only while the marks are those it was made from. */
export function requestedChanges(projectId: string): RequestedChanges | null {
  const list = readList(db().select().from(schema.requestedChanges).where(eq(schema.requestedChanges.projectId, projectId)).get());
  return list && publicList(list);
}

/** The user's yes to exactly the list they were shown: refused when it was replaced, or the marks have changed since it was made. */
export function confirmRequestedChanges(listId: string): RequestedChanges {
  const list = readList(db().select().from(schema.requestedChanges).where(eq(schema.requestedChanges.id, listId)).get());
  if (!list?.current) {
    throw new FailureWithReason("The marks or the list have changed since this list was shown, so it was not confirmed.",
      "What you drew has changed since this list was made, so the assistant has to make a new one.");
  }
  db().update(schema.requestedChanges).set({ confirmed: true }).where(eq(schema.requestedChanges.id, listId)).run();
  announce(list.projectId);
  return { ...publicList(list), confirmed: true };
}

/** The included image views whose render was made with other requested changes than the marks and the list ask for now, in the order of the shot list. */
export const viewsToRenderAgain = (projectId: string): View[] =>
  renderAgain(listImageViews(projectId), listArtifactsOfKind(projectId, "render"), { marks: listMarks(projectId), list: requestedChanges(projectId) });
