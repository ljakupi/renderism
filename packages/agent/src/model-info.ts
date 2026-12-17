// What the assistant is told about the project's SketchUp files: what the app has read from each, and
// the audit of it.
import { modelFiles, openModelJobs, type ModelFile } from "@renderism/blender";
import { listViews, waitForJob } from "@renderism/core";
import { auditModel, type ModelAudit, type Work } from "@renderism/skp";

/** `materialsNotListed`: how many materials were left out of a long list. */
export type AuditedFile = ModelFile & { work: Work; audit: ModelAudit | null; materialsNotListed?: number };

/**
 * The most materials told of, all files together, and names in one list of an audit. The SDK keeps a
 * tool result over 25,000 tokens from the assistant altogether; a material takes about 80.
 */
const MAX_MATERIALS = 200;
const MAX_NAMES = 100;

/** Every SketchUp file with its audit, once none is being read any more. Rejects when `signal` is aborted first; the reading goes on. */
export async function modelInfo(projectId: string, signal: AbortSignal): Promise<{ files: AuditedFile[] }> {
  await orAborted(Promise.all(openModelJobs(projectId).map((job) => waitForJob(job.id))), signal);
  const work = workOf(projectId);
  const files = modelFiles(projectId);
  return { files: files.map((file) => shortened({ ...file, work, audit: auditOf(file, work) }, Math.floor(MAX_MATERIALS / files.length))) };
}

/** A file with a very long list of materials, cut to what fits an answer: those with an unclear name first, whose textures are to be looked at. */
function shortened(file: AuditedFile, maxMaterials: number): AuditedFile {
  const { surfaces, audit } = file;
  if (surfaces.status !== "read" || !audit || surfaces.materials.length <= maxMaterials) return file;
  const unclear = new Set(audit.unclearNames);
  const materials = surfaces.materials.toSorted((a, b) => Number(unclear.has(b.name)) - Number(unclear.has(a.name))).slice(0, maxMaterials);
  const cut = (names: string[]) => (names.length > MAX_NAMES ? [...names.slice(0, MAX_NAMES), `and ${names.length - MAX_NAMES} more`] : names);
  return {
    ...file,
    surfaces: { ...surfaces, materials },
    audit: { ...audit, unclearNames: cut(audit.unclearNames), untextured: cut(audit.untextured), clearGlass: cut(audit.clearGlass) },
    materialsNotListed: surfaces.materials.length - materials.length,
  };
}

/** What the renders are for, by the shot list. A view that is not sorted yet may be either. */
function workOf(projectId: string): Work {
  const views = listViews(projectId);
  if (views.some(({ group }) => group === "exterior")) return "exterior";
  return views.length > 0 && views.every(({ group }) => group === "interior") ? "interior" : null;
}

function auditOf({ surfaces, geometry }: ModelFile, work: Work): ModelAudit | null {
  if (surfaces.status !== "read") return null;
  const { scenes, site } = geometry.status === "read" ? geometry : { scenes: null, site: null };
  return auditModel({ materials: surfaces.materials, scenes, site, work });
}

function orAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((done, failed) => {
    const stop = () => failed(new Error("The turn was stopped before the SketchUp file had been read."));
    if (signal.aborted) return stop();
    signal.addEventListener("abort", stop, { once: true });
    work.then(done, failed).finally(() => signal.removeEventListener("abort", stop));
  });
}
