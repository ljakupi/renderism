// The import of a SketchUp file into the project's 3D scene, as a job. It runs in the lane of the scene,
// so no script changes the scene while it is being filled. The file is read in a process of its own
// (packages/skp), which leaves the model in a folder; Blender builds the scene from that.
import { existsSync, readFileSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { addArtifact, enqueueJob, ensureProjectDirs, FailureWithReason, fileExtension, findRoot, reasonOf, registerJobHandler, resolveInProject, type InputFile, type Job } from "@renderism/core";
import { readSkpModel, type ModelSummary } from "@renderism/skp";
import { z } from "zod";
import type { ExecResult, SceneInfo } from "./jobs.ts";
import { SCENE_FILE } from "./scene-file.ts";
import { blenderBin, blenderWorker } from "./worker.ts";

export const IMPORT_JOB = "blender.import";
/** `source` is the .skp in the project; `label` is the name the user knows it by. */
const payloadSchema = z.object({ source: z.string(), label: z.string() });
/** What worker/import_model.py says about what it built. */
const builtSchema = z.object({ cameras: z.array(z.string()), unreadableImages: z.number().int() });

/** What an import put into the scene: the JSON file of an artifact of the kind "scene_import". */
export type ImportRecord = {
  /** The model file in the project. */
  source: string;
  /** What the file has: placements of groups and components, materials, saved scenes. */
  counts: ModelSummary["counts"];
  /** The saved scenes: `name` as in SketchUp, `object` the camera's name in Blender. */
  cameras: (ModelSummary["cameras"][number] & { object: string })[];
  /** What is not in the scene, and why, in plain words. */
  skipped: ModelSummary["skipped"];
  /** What stands round the building. Null when it could not be told; imports recorded before this was looked at have none. */
  site?: ModelSummary["site"];
};

/** Register the job type that imports a SketchUp file. Safe to call more than once. */
export function registerSkpImportJob() {
  registerJobHandler(IMPORT_JOB, async (job: Job, { signal, progress }) => {
    const { projectId } = job;
    const { source, label } = payloadSchema.parse(job.payload);
    const file = resolveInProject(projectId, source);
    if (!existsSync(file)) {
      throw new FailureWithReason(`${source} is no longer in the project`, "The SketchUp file was removed from the project before its 3D model was imported. Add it again if you need it.");
    }
    if (!existsSync(blenderBin())) {
      throw new FailureWithReason(`Blender not found at ${blenderBin()}. Set BLENDER_BIN in .env.local.`, "The 3D model was not imported, because Blender is not installed where the app looks for it. Install Blender, then add the file again.");
    }
    ensureProjectDirs(projectId);
    await requireEmptyScene(projectId, signal);

    const folder = `scene/import-${job.id.slice(0, 8)}`;
    const relPath = `${folder}.json`;
    try {
      progress(0.1, "Reading the 3D model");
      const summary = await readSkpModel(file, resolveInProject(projectId, folder), { signal });
      progress(0.5, "Building the 3D scene");
      const artifact = await orEmptyScene(projectId, async () => {
        const built = await buildScene(projectId, folder, signal);
        await writeFile(resolveInProject(projectId, relPath), JSON.stringify(recordOf(source, summary, built), null, 2), { signal });
        signal.throwIfAborted();
        return addArtifact({ projectId, kind: "scene_import", relPath, label, meta: { source }, jobId: job.id });
      });
      return { relPath, artifactId: artifact.id };
    } catch (error) {
      await rm(resolveInProject(projectId, relPath), { force: true });
      if (signal.aborted || reasonOf(error)) throw error;
      throw new FailureWithReason(error instanceof Error ? error.message : String(error), "The 3D model could not be brought into the 3D scene. Remove the file and add it again; if it keeps happening, restart the app.", { cause: error });
    } finally {
      await rm(resolveInProject(projectId, folder), { recursive: true, force: true });
    }
  });
}

/** Queue the import of an added SketchUp file. Null, and nothing queued, for any other file. */
export function startSkpImport(input: InputFile): Job | null {
  if (fileExtension(input.filename) !== ".skp") return null;
  return enqueueJob({ projectId: input.projectId, type: IMPORT_JOB, payload: { source: input.relPath, label: input.filename } });
}

/** A scene with something in it is never changed or replaced. One without objects, as looking at the scene makes one, may be filled. */
async function requireEmptyScene(projectId: string, signal: AbortSignal) {
  const blend = resolveInProject(projectId, SCENE_FILE);
  if (!existsSync(blend)) return;
  const { object_count } = await blenderWorker().request<SceneInfo>("info", { blend, limit: 0 }, { timeoutMs: 60_000, signal });
  if (object_count > 0) {
    throw new FailureWithReason(
      `the project's scene already has ${object_count} objects`,
      "This project already has a 3D scene, and it was left as it is. To use this SketchUp file, start a new project with it.",
    );
  }
}

async function buildScene(projectId: string, folder: string, signal: AbortSignal): Promise<z.infer<typeof builtSchema>> {
  const script = readFileSync(resolve(findRoot(), "packages/blender/worker/import_model.py"), "utf8");
  const result = await blenderWorker().request<ExecResult>("exec", {
    blend: resolveInProject(projectId, SCENE_FILE), project_dir: resolveInProject(projectId, "."),
    code: `FOLDER = ${JSON.stringify(folder)}\n${script}`, save: true,
  }, { timeoutMs: 300_000, signal });
  if (!result.ok) throw new Error(`the scene could not be built: ${result.error} (line ${(result.line ?? 1) - 1} of import_model.py)`);
  return builtSchema.parse(JSON.parse(await readFile(resolveInProject(projectId, `${folder}/result.json`), "utf8")));
}

/** Run what fills the empty scene. When it fails or is stopped the scene is removed again, also where Blender has it open. */
async function orEmptyScene<T>(projectId: string, fill: () => Promise<T>): Promise<T> {
  try {
    return await fill();
  } catch (error) {
    const blend = resolveInProject(projectId, SCENE_FILE);
    const worker = blenderWorker();
    // A worker that was stopped with the job, or that stops now, has nothing open.
    if (worker.running) await worker.request("close", { blend }, { timeoutMs: 60_000 }).catch(() => {});
    // Beside the scene: the one before it, and the one Blender was writing when it was stopped.
    for (const path of [blend, `${blend}1`, `${blend}@`]) await rm(path, { force: true });
    throw error;
  }
}

const recordOf = (source: string, { counts, cameras, skipped, site }: ModelSummary, built: z.infer<typeof builtSchema>): ImportRecord => ({
  source, counts, site,
  cameras: cameras.map((camera, i) => ({ ...camera, object: built.cameras[i] ?? camera.name })),
  skipped: built.unreadableImages
    ? [...skipped, { what: "Damaged texture images", count: built.unreadableImages, why: "They could not be opened. Their materials have their average colour instead." }]
    : skipped,
});
