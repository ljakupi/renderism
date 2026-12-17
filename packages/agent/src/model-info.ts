// What the assistant is told about the project's SketchUp files: what the app has read from each, and
// the audit of it.
import { modelFiles, openModelJobs, type ModelFile } from "@renderism/blender";
import { listViews, waitForJob } from "@renderism/core";
import { auditModel, type ModelAudit, type Work } from "@renderism/skp";

/** A file as it is told. `...NotListed`: how many entries were left out of a long list; not there when none was. */
export type AuditedFile = ModelFile & { work: Work; audit: ModelAudit | null; materialsNotListed?: number; tagsNotListed?: number; scenesNotListed?: number };

/** The most entries told of each file's lists; `names` is of each list of the audit, once materials are left out. */
type Limits = { materials: number; tags: number; scenes: number; names: number };
/** With all files together at most this many materials, tags and scenes. */
const LIMITS: Limits = { materials: 200, tags: 100, scenes: 100, names: 100 };
/** The SDK keeps a tool result over 25,000 tokens from the assistant altogether; such JSON has about 2.6 bytes to a token, and some room is left. */
const MAX_ANSWER_BYTES = 50_000;
/** A name comes from the file and can be of any length; this much tells materials apart. */
const MAX_NAME_LENGTH = 120;

/** Every SketchUp file with its audit, once none is being read any more. Rejects when `signal` is aborted first; the reading goes on. */
export async function modelInfo(projectId: string, signal: AbortSignal): Promise<{ files: AuditedFile[] }> {
  await orAborted(Promise.all(openModelJobs(projectId).map((job) => waitForJob(job.id))), signal);
  const work = workOf(projectId);
  return { files: shortened(modelFiles(projectId).map((file) => ({ ...file, work, audit: auditOf(file, work) }))) };
}

/** The files with their names and long lists cut, and cut further until the whole answer is short enough to arrive. */
function shortened(files: AuditedFile[]): AuditedFile[] {
  const share = (limit: number) => Math.floor(limit / files.length);
  let limits: Limits = { materials: share(LIMITS.materials), tags: share(LIMITS.tags), scenes: share(LIMITS.scenes), names: LIMITS.names };
  for (;;) {
    const told = files.map((file) => cutFile(file, limits));
    if (Buffer.byteLength(JSON.stringify({ files: told })) <= MAX_ANSWER_BYTES || Object.values(limits).every((limit) => limit === 0)) return told;
    const less = (limit: number) => Math.floor(limit * 0.8);
    limits = { materials: less(limits.materials), tags: less(limits.tags), scenes: less(limits.scenes), names: less(limits.names) };
  }
}

function cutFile({ surfaces, geometry, audit, ...file }: AuditedFile, limits: Limits): AuditedFile {
  const told: AuditedFile = { ...file, surfaces, geometry, audit };
  if (geometry.status === "read") {
    told.geometry = { ...geometry, scenes: geometry.scenes.slice(0, limits.scenes).map(cutName) };
    if (geometry.scenes.length > limits.scenes) told.scenesNotListed = geometry.scenes.length - limits.scenes;
  }
  if (surfaces.status !== "read" || !audit) return told;

  // Those with an unclear name first: their textures are to be looked at.
  const unclear = new Set(audit.unclearNames);
  const materials = surfaces.materials.length > limits.materials
    ? surfaces.materials.toSorted((a, b) => Number(unclear.has(b.name)) - Number(unclear.has(a.name))).slice(0, limits.materials)
    : surfaces.materials;
  const withCutName = <T extends { name: string }>(entry: T): T => ({ ...entry, name: cutName(entry.name) });
  told.surfaces = { ...surfaces, materials: materials.map(withCutName), tags: surfaces.tags.slice(0, limits.tags).map(withCutName) };
  if (surfaces.tags.length > limits.tags) told.tagsNotListed = surfaces.tags.length - limits.tags;
  const materialsNotListed = surfaces.materials.length - materials.length;
  if (materialsNotListed > 0) told.materialsNotListed = materialsNotListed;

  const cutNames = (names: string[]) => {
    const missing = materialsNotListed > 0 ? names.length - limits.names : 0;
    return missing > 0 ? [...names.slice(0, limits.names).map(cutName), `and ${missing} more`] : names.map(cutName);
  };
  const { savedScenes } = audit;
  told.audit = {
    ...audit,
    unclearNames: cutNames(audit.unclearNames), untextured: cutNames(audit.untextured), clearGlass: cutNames(audit.clearGlass),
    savedScenes: savedScenes === "unknown" ? savedScenes : { ...savedScenes, names: savedScenes.names.slice(0, limits.scenes).map(cutName) },
  };
  return told;
}

/** A longer name ends in "…", and never in half a character. */
const cutName = (name: string) => (name.length > MAX_NAME_LENGTH ? `${name.slice(0, MAX_NAME_LENGTH).replace(/[\uD800-\uDBFF]$/, "")}…` : name);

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
