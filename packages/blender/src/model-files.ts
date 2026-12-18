// What the app knows about the SketchUp files of a project, for the panel in Model and the assistant
// alike. Two jobs read each file, one its surfaces (packages/skp) and one its geometry and saved
// scenes (scene.import in packages/scene; for files added before #152, skp-import.ts); this puts what
// they left together.
import { readFileSync } from "node:fs";
import { fileExtension, GENERAL_REASON, listArtifactsOfKind, listInputs, listJobsOfType, publishedScenes, resolveInProject, type Artifact, type InputFile, type Job } from "@renderism/core";
import { SCENE_IMPORT_JOB } from "@renderism/scene";
import { siteSchema, SKP_MATERIALS_JOB, skpContentsSchema, type SiteContext, type SkpContents } from "@renderism/skp";
import { z } from "zod";
import { IMPORT_JOB } from "./skp-import.ts";

type Unread = { status: "reading" } | { status: "failed"; reason: string };
export type ModelFile = {
  inputId: string;
  filename: string;
  /** The file's path in the project. */
  source: string;
  /** The materials, the tags and the thumbnail, every image by its path in the project. */
  surfaces: Unread | ({ status: "read" } & SkpContents);
  /** The names of the saved scenes, and what stands round the building; null when that was not looked at. */
  geometry: Unread | { status: "read"; scenes: string[]; site: SiteContext | null };
  /** Both readers failed on the file itself, so their reasons are about the same thing. Not there otherwise. */
  unreadable?: true;
};

/** What is needed here of the record of an import (`ImportRecord`). */
const importSchema = z.object({ cameras: z.array(z.object({ name: z.string() })), site: siteSchema.nullish() });

const NEVER_READ = "This file was added before the app could read SketchUp files. Remove it and add it again to see what is in it.";
const STOPPED = "Reading this file was stopped. Remove it and add it again to see what is in it.";
const LOST = "What was read from this file can no longer be opened. Remove the file and add it again.";

/** Every SketchUp file that is in the project now, in the order they were added. */
export function modelFiles(projectId: string): ModelFile[] {
  const files = sketchUpFiles(projectId);
  if (files.length === 0) return [];
  const surfaces = reader(projectId, "materials", SKP_MATERIALS_JOB, (json) => skpContentsSchema.parse(json));
  const imported = reader(projectId, "scene_import", IMPORT_JOB, (json) => {
    const { cameras, site } = importSchema.parse(json);
    return { scenes: cameras.map(({ name }) => name), site: site ?? null };
  });
  const fromScene = sceneReader(projectId);
  const badSurfaces = failedSources(projectId, SKP_MATERIALS_JOB);
  const badGeometry = failedSources(projectId, SCENE_IMPORT_JOB);
  return files.map(({ id, filename, relPath }) => {
    const geometry = fromScene(id, relPath) ?? imported(relPath);
    return { inputId: id, filename, source: relPath, surfaces: surfaces(relPath), geometry, ...(badSurfaces.has(relPath) && badGeometry.has(relPath) ? { unreadable: true } : {}) };
  });
}

/** The files whose newest job of a type failed. One that was stopped has not failed, nor has one whose result was lost later. */
function failedSources(projectId: string, type: string): Set<string> {
  const newest = new Map(listJobsOfType(projectId, type).toReversed().map((job) => [sourceOf(job), job.status]));
  return new Set([...newest].flatMap(([source, status]) => (source !== undefined && status === "failed" ? [source] : [])));
}

/** Finds what scene.import has read from a file; null when it was never started for it. */
function sceneReader(projectId: string): (inputId: string, source: string) => ModelFile["geometry"] | null {
  const jobs = listJobsOfType(projectId, SCENE_IMPORT_JOB);
  const published = new Map(publishedScenes(projectId).map((scene) => [scene.inputId, scene]));
  return (inputId, source) => {
    const job = jobs.find((candidate) => sourceOf(candidate) === source);
    if (!job) return null;
    if (job.status !== "succeeded") return unread(job);
    const scene = published.get(inputId);
    if (!scene || scene.problem) return { status: "failed", reason: scene?.problem ?? LOST };
    // What stands round the building is in the scene's import record, which nothing reads yet.
    return { status: "read", scenes: scene.savedViews.map(({ name }) => name), site: null };
  };
}

/** The jobs that still read a SketchUp file of the project, or wait to. */
export function openModelJobs(projectId: string): Job[] {
  const sources = new Set(sketchUpFiles(projectId).map(({ relPath }) => relPath));
  return [SKP_MATERIALS_JOB, IMPORT_JOB, SCENE_IMPORT_JOB].flatMap((type) => listJobsOfType(projectId, type)).filter((job) => isOpen(job) && sources.has(sourceOf(job) ?? ""));
}

const sketchUpFiles = (projectId: string): InputFile[] => listInputs(projectId).filter(({ filename }) => fileExtension(filename) === ".skp");
const isOpen = ({ status }: Job) => status === "queued" || status === "running";
const sourceOf = ({ payload }: Job) => z.object({ source: z.string() }).safeParse(payload).data?.source;

/** Finds what one kind of job has read from a file: its newest list, else how far the job is or why there is none. */
function reader<T extends object>(projectId: string, kind: string, jobType: string, parse: (json: unknown) => T): (source: string) => Unread | ({ status: "read" } & T) {
  const artifacts = listArtifactsOfKind(projectId, kind);
  const jobs = listJobsOfType(projectId, jobType);
  return (source) => {
    const artifact = artifacts.find(({ meta }) => meta.source === source);
    if (artifact) return contentsOf(artifact, parse);
    const job = jobs.find((candidate) => sourceOf(candidate) === source);
    return job ? unread(job) : { status: "failed", reason: NEVER_READ };
  };
}

/** How far a job is that has left nothing to read, or why it has not. */
function unread(job: Job): Unread {
  if (isOpen(job)) return { status: "reading" };
  return { status: "failed", reason: job.status === "canceled" ? STOPPED : (job.reason ?? GENERAL_REASON) };
}

function contentsOf<T extends object>({ projectId, relPath }: Artifact, parse: (json: unknown) => T): Unread | ({ status: "read" } & T) {
  try {
    return { status: "read", ...parse(JSON.parse(readFileSync(resolveInProject(projectId, relPath), "utf8"))) };
  } catch (error) {
    console.error(`${relPath} of project ${projectId} cannot be read:`, error);
    return { status: "failed", reason: LOST };
  }
}
