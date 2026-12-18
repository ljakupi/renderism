// Reading a SketchUp file that was added to a project, as a job: it runs on its own (the upload does not
// wait for it) and in a lane of its own (it does not wait for renders or the 3D scene).
import { existsSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { addArtifact, enqueueJob, ensureProjectDirs, FailureWithReason, fileExtension, registerJobHandler, resolveInProject, type InputFile, type Job } from "@renderism/core";
import { registerSceneAdapter } from "@renderism/scene";
import { z } from "zod";
import type { SkpContents } from "./contents.ts";
import { extractSkp } from "./extract.ts";
import { sketchUpAdapter } from "./scene/adapter.ts";

export const SKP_MATERIALS_JOB = "skp.materials";
/** `source` is the .skp in the project; `label` is the name the user knows it by. */
const payloadSchema = z.object({ source: z.string(), label: z.string() });

/**
 * Register the job type that reads the materials of a SketchUp file, and the reader that the job
 * scene.import (packages/scene) uses for one. Safe to call more than once.
 */
export function registerSkpJobs() {
  registerSceneAdapter(sketchUpAdapter);
  registerJobHandler(SKP_MATERIALS_JOB, async (job: Job, { signal }) => {
    const { source, label } = payloadSchema.parse(job.payload);
    const file = resolveInProject(job.projectId, source);
    if (!existsSync(file)) {
      throw new FailureWithReason(`${source} is no longer in the project`, "The SketchUp file was removed from the project before its materials were read. Add it again if you need it.");
    }
    ensureProjectDirs(job.projectId);
    // A folder per reading: files are served as never changing, and two models can have textures of one name.
    const folder = `materials/${job.id.slice(0, 8)}`;
    const relPath = `${folder}/materials.json`;
    try {
      const contents = await extractSkp(file, resolveInProject(job.projectId, folder), { signal });
      await writeFile(resolveInProject(job.projectId, relPath), JSON.stringify(inFolder(contents, folder), null, 2), { signal });
      signal.throwIfAborted();
      const artifact = addArtifact({ projectId: job.projectId, kind: "materials", relPath, label, meta: { source }, jobId: job.id });
      return { relPath, artifactId: artifact.id };
    } catch (error) {
      await rm(resolveInProject(job.projectId, folder), { recursive: true, force: true });
      throw error;
    }
  });
}

/** Queue the reading of an added SketchUp file. Null, and nothing queued, for any other file. */
export function startSkpMaterials(input: InputFile): Job | null {
  if (fileExtension(input.filename) !== ".skp") return null;
  return enqueueJob({ projectId: input.projectId, type: SKP_MATERIALS_JOB, payload: { source: input.relPath, label: input.filename } });
}

/** The contents with every file named by its path inside the project, as the app serves it. */
const inFolder = (contents: SkpContents, folder: string): SkpContents => ({
  ...contents,
  thumbnail: contents.thumbnail && `${folder}/${contents.thumbnail}`,
  materials: contents.materials.map((material) => ({
    ...material,
    texture: material.texture && { ...material.texture, file: `${folder}/${material.texture.file}` },
  })),
});
