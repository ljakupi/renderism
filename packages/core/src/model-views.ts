// Views of the 3D model (issue #151): a view in the shot list whose geometry is a published scene
// revision of a model file, not a picture. A model file has many views, so a model view's row has no
// upload (input_id NULL) and the key `model-view/<id>`. Every change of its source is the next row of
// view_revisions, with the keys later results are made stale by (`whatIsStale`).
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { listArtifactsOfKind } from "./artifacts.ts";
import { db, schema } from "./db/client.ts";
import { emitEvent } from "./events.ts";
import { newId, now } from "./ids.ts";
import { modelViewKey, modelVisibility, sourceKeys, type ModelViewSource, type ModelVisibility } from "./model-view-source.ts";
import { requireProject } from "./projects.ts";
import { savedViewsOf, type SavedView } from "./saved-views.ts";
import type { InputFile } from "./types.ts";
import { getView, listViews, ShotListError, SOURCE_MISSING, VIEW_GROUPS, viewName, type View } from "./views.ts";

/** What a new view of the model is made from. */
export const modelViewInput = z.object({
  inputId: z.string({ error: "Say which model file the view is of." }).max(64),
  sceneRevision: z.string({ error: "Say which version of the model file the view is of." }).max(64),
  savedViewId: z.string().max(1000).nullable(),
  name: viewName,
  group: z.enum(VIEW_GROUPS, { error: "A view is either exterior or interior." }).nullable(),
  aspect: z.tuple([z.number().positive().max(100), z.number().positive().max(100)], { error: "A frame's aspect is two positive numbers, such as [16, 9]." }).nullable(),
});
export type ModelViewInput = z.input<typeof modelViewInput>;

/** A scene revision is the first 16 hex characters of a hash; nothing else names a folder of `scenes/`. */
const SCENE_REVISION = /^[0-9a-f]{16}$/;

/** A published version of a model file: the scene the import wrote, and the file it was read from. */
export type PublishedScene = { inputId: string; sceneRevision: string; relPath: string; savedViews: SavedView[] };

function parsed<T>(result: z.ZodSafeParseResult<T>): T {
  if (result.success) return result.data;
  throw new ShotListError(result.error.issues[0]?.message ?? "That view of the model is not valid.");
}

const inputById = (inputId: string): InputFile | undefined => db().select().from(schema.inputs).where(eq(schema.inputs.id, inputId)).get();

/** The model file of the project, or a refusal that says why it cannot have views of its model. */
function modelFileOf(projectId: string, inputId: string): InputFile {
  const input = inputById(inputId);
  if (!input || input.projectId !== projectId) throw new ShotListError("That model file is not in this project. Choose one of the project's model files.");
  if (input.kind !== "model_3d") throw new ShotListError(`${input.filename} is not a model file. A view of the model is made from a SketchUp or FBX file.`);
  return input;
}

/** The scene of `sceneRevision` published for `input`, or a refusal. */
function publishedScene(projectId: string, input: InputFile, sceneRevision: string): PublishedScene {
  const relPath = `scenes/${sceneRevision}/scene.json`;
  const published = SCENE_REVISION.test(sceneRevision) && listArtifactsOfKind(projectId, "scene_revision")
    .some((artifact) => artifact.relPath === relPath && artifact.meta.source === input.relPath);
  if (!published) throw new ShotListError(`That version of ${input.filename} has not been read into the project. Wait until the file has been read, or add it again.`);
  return { inputId: input.id, sceneRevision, relPath, savedViews: savedViewsOf(projectId, relPath) };
}

/**
 * The newest published version of each model file of the project, with its saved views, for
 * choosing what to make a view from. A file not read (yet) has none.
 */
export function publishedScenes(projectId: string): PublishedScene[] {
  const models = new Map(db().select().from(schema.inputs)
    .where(and(eq(schema.inputs.projectId, projectId), eq(schema.inputs.kind, "model_3d"))).all().map((input) => [input.relPath, input]));
  const newest = new Map<string, PublishedScene>();
  for (const artifact of listArtifactsOfKind(projectId, "scene_revision")) {
    const input = typeof artifact.meta.source === "string" ? models.get(artifact.meta.source) : undefined;
    const sceneRevision = /^scenes\/([0-9a-f]{16})\/scene\.json$/.exec(artifact.relPath)?.[1];
    if (!input || !sceneRevision || newest.has(input.id)) continue;
    newest.set(input.id, { inputId: input.id, sceneRevision, relPath: artifact.relPath, savedViews: savedViewsOf(projectId, artifact.relPath) });
  }
  return [...newest.values()];
}

/** The saved view a model view was made from, or undefined for one placed by hand or one that can no longer be read. */
export function savedViewOf(projectId: string, source: ModelViewSource): SavedView | undefined {
  if (source.savedViewId === null || !SCENE_REVISION.test(source.sceneRevision)) return undefined;
  try {
    return savedViewsOf(projectId, `scenes/${source.sceneRevision}/scene.json`).find((view) => view.id === source.savedViewId);
  } catch {
    return undefined;
  }
}

const announce = (projectId: string) => emitEvent(projectId, { type: "views.updated", views: listViews(projectId) });

type Tx = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0];

function storeRevision(tx: Tx, projectId: string, viewId: string, revision: number, source: ModelViewSource) {
  const keys = sourceKeys(source);
  tx.insert(schema.viewRevisions).values({
    id: newId(), projectId, viewId, revision, source: JSON.stringify(source), geometryKey: keys.geometryKey, cameraKey: keys.cameraKey, createdAt: now(),
  }).run();
}

/**
 * Add a view of the 3D model at the end of the shot list: from a saved view of the model file, whose
 * hidden layers and parts it starts with, or placed by hand (`savedViewId` null) with nothing hidden.
 * Its camera stays unset. Refused, with nothing stored, for a file that is not one of the project's
 * model files, a version of it that was not read, or a saved view that is not in that version.
 */
export function addModelView(projectId: string, input: ModelViewInput): View {
  requireProject(projectId);
  const { inputId, sceneRevision, savedViewId, name, group, aspect } = parsed(modelViewInput.safeParse(input));
  const file = modelFileOf(projectId, inputId);
  const scene = publishedScene(projectId, file, sceneRevision);
  let visibility: ModelVisibility = { hiddenLayers: [], hiddenOccurrences: [] };
  if (savedViewId !== null) {
    const saved = scene.savedViews.find((candidate) => candidate.id === savedViewId);
    if (!saved) throw new ShotListError(`${file.filename} has no saved view with the id ${savedViewId} in that version. Choose one of its saved views, or make a new view of the model.`);
    visibility = { hiddenLayers: saved.hiddenLayers, hiddenOccurrences: saved.hiddenOccurrences };
  }
  const source: ModelViewSource = { kind: "model", inputId, sceneRevision, savedViewId, camera: null, aspect, visibility };

  const id = newId();
  db().transaction((tx) => {
    const last = tx.select({ position: sql<number | null>`max(${schema.views.position})` }).from(schema.views).where(eq(schema.views.projectId, projectId)).get();
    tx.insert(schema.views).values({
      id, projectId, inputId: null, relPath: modelViewKey(id), name, group, position: (last?.position ?? -1) + 1, included: true,
      createdAt: now(), source: JSON.stringify(source), revision: 1,
    }).run();
    storeRevision(tx, projectId, id, 1, source);
  }, { behavior: "immediate" });
  announce(projectId);
  return requireModelView(id);
}

function requireModelView(viewId: string): View & { source: ModelViewSource } {
  const view = getView(viewId);
  if (!view) throw new ShotListError(`View ${viewId} not found.`);
  const { source } = view;
  if (!source) throw new ShotListError(`"${view.name}" is a view of an uploaded image, not of the model.`);
  return { ...view, source };
}

/**
 * Store a new source of a model view as its next revision, if the view is still at `expected`: a
 * change made from an older revision is refused, so two changes cannot overwrite each other unseen.
 */
function changeSource(view: View, expected: number, source: ModelViewSource): View {
  const revision = expected + 1;
  const stored = db().transaction((tx) => {
    const { changes } = tx.update(schema.views).set({ source: JSON.stringify(source), revision })
      .where(and(eq(schema.views.id, view.id), eq(schema.views.revision, expected))).run();
    if (changes !== 1) return false;
    storeRevision(tx, view.projectId, view.id, revision, source);
    return true;
  }, { behavior: "immediate" });
  if (!stored) throw new ShotListError(`"${view.name}" was changed in the meantime. Look at it again and make the change once more.`);
  announce(view.projectId);
  return requireModelView(view.id);
}

/** Show a model view in another published version of its model file, with the same hidden layers and parts. */
export function moveModelView(viewId: string, sceneRevision: string): View {
  const view = requireModelView(viewId);
  const file = inputById(view.source.inputId);
  if (!file) throw new ShotListError(SOURCE_MISSING.message);
  publishedScene(view.projectId, file, sceneRevision);
  return changeSource(view, view.revision, { ...view.source, sceneRevision });
}

/** Set what of the model is hidden in a view. `expectedRevision`: the revision the change was made from. */
export function setModelVisibility(viewId: string, visibility: ModelVisibility, expectedRevision: number): View {
  const hidden = parsed(modelVisibility.safeParse(visibility));
  const view = requireModelView(viewId);
  if (view.revision !== expectedRevision) throw new ShotListError(`"${view.name}" was changed in the meantime. Look at it again and make the change once more.`);
  return changeSource(view, expectedRevision, { ...view.source, visibility: hidden });
}
