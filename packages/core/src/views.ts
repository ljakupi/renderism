// The shot list: one ordered list of a project's views that the user controls (issue #39). A view
// has an identity of its own, so renaming or moving it changes nothing that points at it; renders
// still find their view by its image (`relPath`, a render's meta.source). A view of the 3D model
// (issue #151, model-views.ts) has no upload of its own and is left alone by the uploads.
import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "./db/client.ts";
import { emitEvent } from "./events.ts";
import { newId, now } from "./ids.ts";
import { parseViewSource, type ModelViewSource } from "./model-view-source.ts";
import { MAX_VIEW_NAME, defaultViewName } from "./view-names.ts";
import { routeOf } from "./view-route.ts";

export { MAX_VIEW_NAME, defaultViewName };

export const VIEW_GROUPS = ["exterior", "interior"] as const;
export type ViewGroup = (typeof VIEW_GROUPS)[number];

/** The user's decision on a view's chosen render; null while there is none ("to review" once the view has a render). */
export const VIEW_REVIEWS = ["approved", "needs-changes"] as const;
export type ViewReview = (typeof VIEW_REVIEWS)[number];

type ViewRow = typeof schema.views.$inferSelect;

/** What keeps a view from being rendered until it is resolved, in words for the architect. */
export type ViewHold = { code: "source-missing"; message: string };
export const SOURCE_MISSING: ViewHold = {
  code: "source-missing",
  message: "The model file of this view was removed. Add it again, or remove the view.",
};

export type View = Omit<ViewRow, "group" | "review" | "source"> & {
  group: ViewGroup | null;
  review: ViewReview | null;
  /** Where a view of the 3D model comes from; null for a view of an uploaded image. */
  source: ModelViewSource | null;
  /** What keeps the view from being rendered; empty while nothing does. */
  holds: ViewHold[];
};

export const viewName = z
  .string()
  .trim()
  .min(1, "A view's name cannot be empty.")
  .max(MAX_VIEW_NAME, `A view's name can be at most ${MAX_VIEW_NAME} characters long.`);

/** What may change about one view. Whether it is included is the user's to decide (the agent's tool leaves it out). */
export const viewPatch = z.object({
  name: viewName.optional(),
  group: z.enum(VIEW_GROUPS, { error: "A view is either exterior or interior." }).optional(),
  included: z.boolean({ error: "Whether a view is included is true or false." }).optional(),
});
export type ViewPatch = z.input<typeof viewPatch>;

/** The longest note on what needs changing, in characters. */
export const MAX_REVIEW_NOTE = 10_000;

/** A decision on a view: approved, or needs changes with a note on what. */
export const viewReviewInput = z.discriminatedUnion(
  "review",
  [
    z.object({ review: z.literal("approved") }),
    z.object({
      review: z.literal("needs-changes"),
      note: z
        .string()
        .trim()
        .min(1, "Say what needs changing: the note cannot be empty.")
        .max(MAX_REVIEW_NOTE, `A note on what needs changing can be at most ${MAX_REVIEW_NOTE.toLocaleString("en")} characters long.`),
    }),
  ],
  { error: "A view is either approved or needs changes." },
);
export type ViewReviewInput = z.input<typeof viewReviewInput>;

const toGroup = (value: string | null): ViewGroup | null => VIEW_GROUPS.find((group) => group === value) ?? null;
const toReview = (value: string | null): ViewReview | null => VIEW_REVIEWS.find((review) => review === value) ?? null;
/** The ids of the project's uploads, against which a model view's file is checked. */
const inputIdsOf = (projectId: string): ReadonlySet<string> =>
  new Set(db().select({ id: schema.inputs.id }).from(schema.inputs).where(eq(schema.inputs.projectId, projectId)).all().map((input) => input.id));

function fromRow(row: ViewRow, inputIds: ReadonlySet<string>): View {
  const source = parseViewSource(row.source);
  const holds = source && !inputIds.has(source.inputId) ? [SOURCE_MISSING] : [];
  return { ...row, group: toGroup(row.group), review: toReview(row.review), source, holds };
}

/** A change to the shot list that was refused, with the reason in a sentence. */
export class ShotListError extends Error {}

function storedViews(projectId: string): View[] {
  const inputIds = inputIdsOf(projectId);
  return db().select().from(schema.views).where(eq(schema.views.projectId, projectId))
    .orderBy(asc(schema.views.position), asc(schema.views.createdAt)).all().map((row) => fromRow(row, inputIds));
}

/**
 * Bring the stored list in line with the project's uploads: every view of the design (an input of
 * kind "snapshot") has exactly one view, at the end of the list when it is new, and a view whose
 * upload is gone or is no longer a view of the design leaves the list. Returns whether anything changed.
 */
function syncViews(projectId: string): boolean {
  if (!listChanges(db(), projectId)) return false;
  // Read again and written in one transaction, and an upload has at most one view (a unique index),
  // so two processes bringing the list in line at once cannot each add a view for the same upload.
  return db().transaction((tx) => {
    const changes = listChanges(tx, projectId);
    if (!changes) return false;
    let position = Math.max(-1, ...changes.current.map((view) => view.position));
    for (const view of changes.gone) {
      tx.delete(schema.marks).where(eq(schema.marks.viewId, view.id)).run();
      tx.delete(schema.views).where(eq(schema.views.id, view.id)).run();
    }
    for (const input of changes.added) {
      position += 1;
      tx.insert(schema.views).values({
        id: newId(), projectId, inputId: input.id, relPath: input.relPath, name: defaultViewName(input.filename),
        group: null, position, included: true, createdAt: now(),
      }).onConflictDoNothing().run();
    }
    return true;
  }, { behavior: "immediate" });
}

type Reader = Pick<ReturnType<typeof db>, "select">;

/** The views whose upload is gone and the uploads without a view, or null when the list is in line. */
function listChanges(reader: Reader, projectId: string) {
  const snapshots = reader
    .select({ id: schema.inputs.id, filename: schema.inputs.filename, relPath: schema.inputs.relPath })
    .from(schema.inputs)
    .where(and(eq(schema.inputs.projectId, projectId), eq(schema.inputs.kind, "snapshot")))
    // rowid breaks ties between uploads stored in the same millisecond.
    .orderBy(asc(schema.inputs.createdAt), sql`rowid`)
    .all();
  const current = reader.select().from(schema.views).where(eq(schema.views.projectId, projectId)).all();
  const snapshotIds = new Set(snapshots.map((input) => input.id));
  const listed = new Set(current.map((view) => view.inputId));
  const gone = current.filter((view) => view.inputId !== null && !snapshotIds.has(view.inputId));
  const added = snapshots.filter((input) => !listed.has(input.id));
  return gone.length || added.length ? { current, gone, added } : null;
}

/**
 * The shot list, in its order. Every view of the design is in it exactly once; a project's
 * existing uploads get theirs the first time it is read.
 */
export function listViews(projectId: string): View[] {
  syncViews(projectId);
  return storedViews(projectId);
}

/** The views the image route renders, in the list's order: without the views of the 3D model. */
export const listImageViews = (projectId: string): View[] => listViews(projectId).filter((view) => routeOf(view) === "image");

/** Tell open pages the whole list, in its order. */
const announce = (projectId: string, views: View[]) => emitEvent(projectId, { type: "views.updated", views });

/**
 * After the project's uploads changed: update the list, and tell open pages when it changed. With
 * `removed`, the upload just removed: views of the 3D model made from it are now held, which open
 * pages are told too.
 */
export function refreshViews(projectId: string, removed?: string) {
  const changed = syncViews(projectId);
  if (!changed && removed === undefined) return;
  const views = storedViews(projectId);
  if (changed || views.some((view) => view.source?.inputId === removed)) announce(projectId, views);
}

/** The view rendered from `relPath`, if that image is a view of the project. */
export const viewOfSource = (projectId: string, relPath: string): View | undefined =>
  listViews(projectId).find((view) => view.relPath === relPath);

/** One view's changes, by its id. */
export type ViewEdit = ViewPatch & { id: string };

/** The first problem of a refused change, as a sentence. */
function parsed<T>(result: z.ZodSafeParseResult<T>): T {
  if (result.success) return result.data;
  throw new ShotListError(result.error.issues[0]?.message ?? "That change to the view is not valid.");
}

/**
 * Change several views and, with `order` (view ids), the list's order, all or nothing: anything
 * refused is refused with a message before anything is stored. Returns the new list.
 */
export function editViews(projectId: string, edits: readonly ViewEdit[], order?: readonly string[]): View[] {
  const current = listViews(projectId);
  const known = new Set(current.map((view) => view.id));
  const changes = edits.map(({ id, ...patch }) => {
    if (!known.has(id)) throw new ShotListError(`View ${id} not found in this project.`);
    return { id, patch: parsed(viewPatch.safeParse(patch)) };
  });
  if (order && (order.length !== current.length || new Set(order).size !== order.length || !order.every((id) => known.has(id)))) {
    throw new ShotListError(`The new order must name every view of the project exactly once (${current.length} views).`);
  }

  db().transaction((tx) => {
    for (const { id, patch } of changes) {
      if (Object.keys(patch).length) tx.update(schema.views).set(patch).where(eq(schema.views.id, id)).run();
    }
    order?.forEach((id, position) => tx.update(schema.views).set({ position }).where(eq(schema.views.id, id)).run());
  });
  const views = storedViews(projectId);
  announce(projectId, views);
  return views;
}

/** One view by its id, or undefined when it is not (any longer) in a shot list. */
export function getView(viewId: string): View | undefined {
  const row = db().select().from(schema.views).where(eq(schema.views.id, viewId)).get();
  return row ? fromRow(row, inputIdsOf(row.projectId)) : undefined;
}

/** Rename a view, sort it as exterior or interior, or leave it out or include it again. */
export function updateView(viewId: string, patch: ViewPatch): View {
  const row = getView(viewId);
  if (!row) throw new ShotListError(`View ${viewId} not found.`);
  const view = editViews(row.projectId, [{ ...patch, id: viewId }]).find((candidate) => candidate.id === viewId);
  if (!view) throw new ShotListError(`View ${viewId} not found.`);
  return view;
}

/** Put the views in a new order: every view of the project exactly once. */
export const reorderViews = (projectId: string, viewIds: readonly string[]): View[] => editViews(projectId, [], viewIds);

/** Store the user's decision on a view's chosen render, and tell open pages. Approving clears the note. */
export function setViewReview(viewId: string, input: ViewReviewInput): View {
  const decision = parsed(viewReviewInput.safeParse(input));
  const view = getView(viewId);
  if (!view) throw new ShotListError(`View ${viewId} not found.`);
  const note = decision.review === "needs-changes" ? decision.note : "";
  return storeReview(view, { review: decision.review, reviewNote: note });
}

/**
 * After a new render of the view from `relPath`: its earlier decision was about another render, so
 * the view is to review again. Does nothing when the image is not a view or has no decision.
 */
export function clearViewReview(projectId: string, relPath: string): View | undefined {
  const view = viewOfSource(projectId, relPath);
  if (!view || (view.review === null && view.reviewNote === "")) return view;
  return storeReview(view, { review: null, reviewNote: "" });
}

function storeReview(view: View, review: Pick<View, "review" | "reviewNote">): View {
  db().update(schema.views).set(review).where(eq(schema.views.id, view.id)).run();
  const views = storedViews(view.projectId);
  announce(view.projectId, views);
  return views.find((candidate) => candidate.id === view.id) ?? { ...view, ...review };
}
