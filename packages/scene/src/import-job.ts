// The job scene.import: one immutable scene revision per model file and reader. The file is hashed,
// its reader picked by its content, and the reader writes into a private attempt folder. Only a scene
// that readScene accepts, of a file still in the project, is renamed to scenes/<revision>/ and
// registered. The attempt folder is removed in every outcome.
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, open, readdir, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { addArtifact, enqueueJob, ensureProjectDirs, FailureWithReason, getArtifactByPath, reasonOf, registerJobHandler, resolveInProject, type InputFile, type Job, type JobContext } from "@renderism/core";
import { z } from "zod";
import { adapterFor, hasAdapterForName, isRefusal, SNIFF_BYTES } from "./adapters.ts";
import { IMPORT_JSON, readScene, SCENE_JSON, type ReadScene, type ReadSceneOptions } from "./buffers.ts";
import { SceneFailure } from "./findings.ts";
import { SCENE_REVISION, sceneRevision } from "./revision.ts";
import { importRecordSchema } from "./schema.ts";

export const SCENE_IMPORT_JOB = "scene.import";
export const SCENE_REVISION_KIND = "scene_revision";
const SCENES = "scenes";
const ATTEMPT_PREFIX = ".attempt-";

/** `source` is the model file in the project; `label` the name the user knows it by. */
const payloadSchema = z.object({ source: z.string(), label: z.string() });
export type SceneImportResult = { sceneRevision: string; relPath: string; artifactId: string };

/** Register the job type that imports a model file into a scene revision. Safe to call more than once. */
export function registerSceneJobs() {
  registerJobHandler(SCENE_IMPORT_JOB, importScene);
}

/**
 * Queue the import of an added file. Null, and nothing queued, when no registered reader takes files
 * with its extension: with none registered, an upload goes on as before.
 */
export function startSceneImport(input: InputFile): Job | null {
  if (!hasAdapterForName(input.filename)) return null;
  return enqueueJob({ projectId: input.projectId, type: SCENE_IMPORT_JOB, payload: { source: input.relPath, label: input.filename } });
}

/** A published scene revision, checked; null when the project has no such revision. */
export async function publishedScene(projectId: string, revision: string, options: ReadSceneOptions = {}): Promise<ReadScene | null> {
  if (!SCENE_REVISION.test(revision)) return null;
  const folder = resolveInProject(projectId, `${SCENES}/${revision}`);
  if (!existsSync(join(folder, SCENE_JSON))) return null;
  return readScene(folder, options);
}

const removed = (source: string) => new FailureWithReason(
  `${source} is no longer in the project`,
  "The model file was removed from the project before its 3D model was imported. Add it again if you need it.",
);

async function importScene(job: Job, { signal, progress }: JobContext): Promise<SceneImportResult> {
  const { projectId } = job;
  const { source, label } = payloadSchema.parse(job.payload);
  await removeLeftoverAttempts(projectId);
  const file = resolveInProject(projectId, source);
  if (!existsSync(file)) throw removed(source);

  progress(0.02, "Checking the model file");
  const fileSha256 = await hashFile(file, signal);
  const adapter = adapterFor(label, await readHead(file));
  if (isRefusal(adapter)) throw new SceneFailure(adapter.code, adapter.detail, adapter.message);
  const revision = sceneRevision({ fileSha256, adapterId: adapter.id, adapterVersion: adapter.version, settings: adapter.settings });
  const relPath = `${SCENES}/${revision}/${SCENE_JSON}`;
  const published = resolveInProject(projectId, `${SCENES}/${revision}`);
  const register = () => getArtifactByPath(projectId, relPath) ?? addArtifact({
    projectId, kind: SCENE_REVISION_KIND, relPath, label, jobId: job.id,
    meta: { source, sceneRevision: revision, adapter: adapter.id, adapterVersion: adapter.version },
  });
  ensureProjectDirs(projectId);
  if (existsSync(published)) return { sceneRevision: revision, relPath, artifactId: register().id };

  const attempt = resolveInProject(projectId, `${SCENES}/${ATTEMPT_PREFIX}${job.id.slice(0, 8)}`);
  await rm(attempt, { recursive: true, force: true });
  await mkdir(attempt, { recursive: true });
  try {
    progress(0.05, "Reading the 3D model");
    await adapter.extract(file, attempt, { signal, progress: (value, message) => progress(0.05 + 0.85 * value, message) });
    signal.throwIfAborted();
    progress(0.9, "Checking the 3D model");
    await readScene(attempt, { signal });
    await checkImportRecord(attempt, revision);
    signal.throwIfAborted();
    if (!existsSync(file)) throw removed(source);
    // Jobs of one lane run one after the other, so only a revision published before this job started is here.
    if (!existsSync(published)) await rename(attempt, published);
    return { sceneRevision: revision, relPath, artifactId: register().id };
  } catch (error) {
    if (signal.aborted || reasonOf(error)) throw error;
    throw new FailureWithReason(
      `the reader ${adapter.id} failed: ${error instanceof Error ? error.message : String(error)}`,
      "The 3D model could not be read from this file. Save it again from SketchUp or Archicad and add it again; if it keeps happening, restart the app.",
      { cause: error },
    );
  } finally {
    await rm(attempt, { recursive: true, force: true });
  }
}

/**
 * Remove the attempt folders an interrupted import left behind (a crash or a restart during extract).
 * The scene lane runs one job at a time, so none of them belongs to a running job. Housekeeping: one
 * that cannot be removed does not stop the import; the next import tries again.
 */
async function removeLeftoverAttempts(projectId: string) {
  const scenes = resolveInProject(projectId, SCENES);
  const entries = await readdir(scenes, { withFileTypes: true }).catch((error: unknown) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return [];
    throw error;
  });
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith(ATTEMPT_PREFIX)) continue;
    try {
      await rm(join(scenes, entry.name), { recursive: true, force: true });
    } catch (error) {
      console.error(`The unfinished import ${entry.name} of project ${projectId} could not be removed:`, error);
    }
  }
}

/** import.json is there, follows the contract, and names the revision it was written for. */
async function checkImportRecord(folder: string, revision: string) {
  const reason = "Part of the 3D model came out damaged when the file was read, so it was not used. Add the file again; if this keeps happening, save it again from SketchUp or Archicad first.";
  let json: unknown;
  try {
    json = JSON.parse(await readFile(join(folder, IMPORT_JSON), "utf8"));
  } catch (error) {
    throw new SceneFailure("scene-invalid", `${IMPORT_JSON} could not be read: ${error instanceof Error ? error.message : String(error)}`, reason);
  }
  const record = importRecordSchema.safeParse(json);
  if (!record.success) throw new SceneFailure("scene-invalid", `${IMPORT_JSON} does not match the contract: ${record.error.issues[0]?.message ?? "invalid"}`, reason);
  if (record.data.sceneRevision !== revision) throw new SceneFailure("scene-invalid", `${IMPORT_JSON} names revision ${record.data.sceneRevision}, expected ${revision}`, reason);
}

async function hashFile(file: string, signal: AbortSignal): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file, { signal })) hash.update(chunk);
  return hash.digest("hex");
}

async function readHead(file: string): Promise<Uint8Array> {
  const handle = await open(file, "r");
  try {
    const head = new Uint8Array(SNIFF_BYTES);
    const { bytesRead } = await handle.read(head, 0, SNIFF_BYTES, 0);
    return head.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}
