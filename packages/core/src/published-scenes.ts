// Which scene revisions were read from which model file, and what views can be made from them. The
// scene import (@renderism/scene) publishes a revision once: an artifact that names the file it was
// first read from. A file with the same bytes gives the same revision and no second artifact, so the
// result of each file's own import says it too.
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { listArtifactsOfKind } from "./artifacts.ts";
import { db, schema } from "./db/client.ts";
import { listJobsOfType } from "./jobs.ts";
import { savedViewsOf, type SavedView } from "./saved-views.ts";
import type { InputFile } from "./types.ts";
import { ShotListError } from "./views.ts";

/** A published version of a model file, with the saved views it has. `problem`: why it cannot be used any more, in a sentence for the architect. */
export type PublishedScene = { inputId: string; sceneRevision: string; savedViews: SavedView[]; problem?: string };

/** A scene revision is the first 16 hex characters of a hash; nothing else names a folder of `scenes/`. */
const SCENE_FILE = /^scenes\/([0-9a-f]{16})\/scene\.json$/;
export const sceneFile = (sceneRevision: string) => `scenes/${sceneRevision}/scene.json`;

const importPayload = z.object({ source: z.string() });
const importResult = z.object({ sceneRevision: z.string() });

/** Every reading of a model file that gave a published revision, newest first. `source` is the file in the project. */
function readings(projectId: string): { source: string; sceneRevision: string; at: number }[] {
  const published = new Set<string>();
  const first = listArtifactsOfKind(projectId, "scene_revision").flatMap(({ relPath, meta, createdAt }) => {
    const sceneRevision = SCENE_FILE.exec(relPath)?.[1];
    if (!sceneRevision) return [];
    published.add(sceneRevision);
    return typeof meta.source === "string" ? [{ source: meta.source, sceneRevision, at: createdAt }] : [];
  });
  const imports = listJobsOfType(projectId, "scene.import").flatMap((job) => {
    const source = importPayload.safeParse(job.payload).data?.source;
    const sceneRevision = importResult.safeParse(job.result).data?.sceneRevision;
    if (job.status !== "succeeded" || !source || !sceneRevision || !published.has(sceneRevision)) return [];
    // The reading the artifact records is told by the artifact.
    if (first.some((reading) => reading.source === source && reading.sceneRevision === sceneRevision)) return [];
    return [{ source, sceneRevision, at: job.finishedAt ?? job.createdAt }];
  });
  return [...first, ...imports].sort((a, b) => b.at - a.at);
}

/** The saved views of `sceneRevision` as read from `input`, or a refusal. */
export function savedViewsOfPublished(projectId: string, input: InputFile, sceneRevision: string): SavedView[] {
  if (!readings(projectId).some((reading) => reading.source === input.relPath && reading.sceneRevision === sceneRevision)) {
    throw new ShotListError(`That version of ${input.filename} has not been read into the project. Wait until the file has been read, or add it again.`);
  }
  return savedViewsOf(projectId, sceneFile(sceneRevision));
}

/**
 * The newest published version of each model file of the project, with its saved views, for choosing
 * what to make a view from. A file not read (yet) has none; one whose scene cannot be used any more
 * says so and keeps nothing from the others.
 */
export function publishedScenes(projectId: string): PublishedScene[] {
  const all = readings(projectId);
  const models = db().select().from(schema.inputs).where(and(eq(schema.inputs.projectId, projectId), eq(schema.inputs.kind, "model_3d"))).all();
  return models.flatMap((input): PublishedScene[] => {
    const newest = all.find((reading) => reading.source === input.relPath);
    if (!newest) return [];
    const scene = { inputId: input.id, sceneRevision: newest.sceneRevision };
    try {
      return [{ ...scene, savedViews: savedViewsOf(projectId, sceneFile(newest.sceneRevision)) }];
    } catch (error) {
      if (!(error instanceof ShotListError)) throw error;
      return [{ ...scene, savedViews: [], problem: error.message }];
    }
  });
}
