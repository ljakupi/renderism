// What the app knows about the SketchUp files of a project, for the panel in Model and the assistant
// alike. Two jobs read each file, one its surfaces (packages/skp) and one its geometry and saved
// scenes (skp-import.ts); this puts what they left together.
import { readFileSync } from "node:fs";
import { fileExtension, GENERAL_REASON, listArtifactsOfKind, listInputs, listJobsOfType, resolveInProject, type Artifact, type InputFile, type Job } from "@renderism/core";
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
};

/** What is needed here of the record of an import (`ImportRecord`). */
const importSchema = z.object({ cameras: z.array(z.object({ name: z.string() })), site: siteSchema.nullish() });

const NEVER_READ = "This file was added before the app could read SketchUp files. Remove it and add it again to see what is in it.";
const STOPPED = "Reading this file was stopped. Remove it and add it again to see what is in it.";
/** Since files are read into a scene revision (scene.import, packages/scene) and no longer into Blender's scene. */
const SCENES_NOT_LISTED = "The saved scenes of this file are not listed here yet.";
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
  const toBlender = new Set(listJobsOfType(projectId, IMPORT_JOB).map(sourceOf));
  const sceneImports = listJobsOfType(projectId, SCENE_IMPORT_JOB);
  const geometry = (source: string): ModelFile["geometry"] => {
    const read = imported(source);
    const job = toBlender.has(source) ? undefined : sceneImports.find((candidate) => sourceOf(candidate) === source);
    if (read.status === "read" || !job) return read;
    return { status: "failed", reason: job.status === "failed" ? (job.reason ?? GENERAL_REASON) : SCENES_NOT_LISTED };
  };
  return files.map(({ id, filename, relPath }) => ({ inputId: id, filename, source: relPath, surfaces: surfaces(relPath), geometry: geometry(relPath) }));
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
    if (!job) return { status: "failed", reason: NEVER_READ };
    if (isOpen(job)) return { status: "reading" };
    return { status: "failed", reason: job.status === "canceled" ? STOPPED : (job.reason ?? GENERAL_REASON) };
  };
}

function contentsOf<T extends object>({ projectId, relPath }: Artifact, parse: (json: unknown) => T): Unread | ({ status: "read" } & T) {
  try {
    return { status: "read", ...parse(JSON.parse(readFileSync(resolveInProject(projectId, relPath), "utf8"))) };
  } catch (error) {
    console.error(`${relPath} of project ${projectId} cannot be read:`, error);
    return { status: "failed", reason: LOST };
  }
}
