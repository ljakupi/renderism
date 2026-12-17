import { addArtifact, ensureProjectDirs, newId, registerJobHandler, resolveInProject, runJob, type Job } from "@renderism/core";
import { z } from "zod";
import { SCENE_FILE } from "./scene-file.ts";
import { registerSkpImportJob } from "./skp-import.ts";
import { blenderWorker } from "./worker.ts";

const vec3 = z.tuple([z.number(), z.number(), z.number()]);

export const execPayload = z.object({
  code: z.string().min(1).max(200_000),
  save: z.boolean().default(true),
});
export const previewPayload = z.object({
  view: z.enum(["perspective", "top"]).default("perspective"),
  mode: z.enum(["shaded", "clay"]).default("shaded"),
  eye: vec3.optional(),
  target: vec3.optional(),
  lens: z.number().min(8).max(200).default(20),
  camera: z.string().optional(),
  cutHeight: z.number().optional(),
  width: z.number().int().min(160).max(1920).default(960),
  height: z.number().int().min(120).max(1920).default(540),
  label: z.string().max(120).default(""),
});

export type ExecResult = { ok: boolean; stdout: string; error?: string; line?: number | null; saved?: boolean; reverted?: boolean; object_count?: number; seconds: number };
export type PreviewResult = { relPath: string; artifactId: string; engine: string; width: number; height: number; seconds: number; bounds: { min: number[]; max: number[] } };
export type SceneInfo = {
  file: string | null; units: string; object_count: number; truncated: boolean;
  objects: Array<{ name: string; type: string; location: number[]; dimensions: number[]; collection: string | null; materials: string[] }>;
  bounds: { min: number[]; max: number[] } | null; cameras: string[]; lights: string[]; materials: string[]; collections: string[];
};

const blend = (projectId: string) => resolveInProject(projectId, SCENE_FILE);

/** Register the Blender job types. Safe to call more than once. */
export function registerBlenderJobs() {
  registerSkpImportJob();

  registerJobHandler("blender.exec", async (job: Job, ctx) => {
    const payload = execPayload.parse(job.payload);
    ctx.progress(0.1, "Running scene script");
    return blenderWorker().request<ExecResult>(
      "exec",
      { blend: blend(job.projectId), project_dir: ensureProjectDirs(job.projectId), code: payload.code, save: payload.save },
      { timeoutMs: 300_000, signal: ctx.signal },
    );
  });

  registerJobHandler("blender.info", async (job: Job, ctx) => {
    const info = await blenderWorker().request<SceneInfo>("info", { blend: blend(job.projectId) }, { timeoutMs: 60_000, signal: ctx.signal });
    return { ...info, file: SCENE_FILE }; // the path inside the project, not the machine's absolute path
  });

  registerJobHandler("blender.preview", async (job: Job, ctx): Promise<PreviewResult> => {
    const payload = previewPayload.parse(job.payload);
    if (payload.view === "perspective" && !payload.camera && !(payload.eye && payload.target)) {
      throw new Error("a perspective preview needs eye and target, or the name of a camera in the scene");
    }
    ensureProjectDirs(job.projectId);
    const relPath = `previews/${newId().slice(0, 8)}.png`;
    ctx.progress(0.1, "Rendering preview");
    const params = {
      blend: blend(job.projectId), out: resolveInProject(job.projectId, relPath), view: payload.view, mode: payload.mode,
      eye: payload.eye, target: payload.target, lens: payload.lens, camera: payload.camera,
      cut_height: payload.cutHeight, width: payload.width, height: payload.height,
    };
    const worker = blenderWorker();
    let result: Omit<PreviewResult, "relPath" | "artifactId">;
    try {
      result = await worker.request("preview", params, { timeoutMs: 180_000, signal: ctx.signal });
    } catch (error) {
      // GPU engines can be unavailable in a headless session; Cycles always works.
      if (ctx.signal.aborted || !/render|engine|gpu|context|draw/i.test(String(error))) throw error;
      ctx.progress(0.3, "Retrying preview with Cycles");
      result = await worker.request("preview", { ...params, engine: "CYCLES", samples: 16 }, { timeoutMs: 300_000, signal: ctx.signal });
    }
    const artifact = addArtifact({
      projectId: job.projectId, kind: "preview", relPath, jobId: job.id,
      label: payload.label || (payload.view === "top" ? "Top view" : "Preview"),
      meta: { view: payload.view, mode: payload.mode, eye: payload.eye, target: payload.target, lens: payload.lens, camera: payload.camera, engine: result.engine },
    });
    return { ...result, relPath, artifactId: artifact.id };
  });
}

export const sceneExec = (projectId: string, payload: z.input<typeof execPayload>) =>
  runJob<ExecResult>({ projectId, type: "blender.exec", payload }).then((r) => r.result);
export const scenePreview = (projectId: string, payload: z.input<typeof previewPayload>) =>
  runJob<PreviewResult>({ projectId, type: "blender.preview", payload }).then((r) => r.result);
export const sceneInfo = (projectId: string) =>
  runJob<SceneInfo>({ projectId, type: "blender.info" }).then((r) => r.result);
