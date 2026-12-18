// A render of a published scene revision into a folder of the project. The request is checked here, the
// worker (or its stand-in) writes into physical/.attempt-<id>/, and only a complete result leaves it.
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { ensureProjectDirs, FailureWithReason, listProjects, newId, resolveInProject, stubSwitchedOn } from "@renderism/core";
import { publishedScene, SCENE_JSON, SCENE_REVISION } from "@renderism/scene";
import { PASS_BYTES, renderRecordSchema, renderRequestSchema, type RenderRecord, type RenderRequest } from "./schema.ts";
import { renderStandIn } from "./stand-in.ts";
import { physicalWorker, RENDER_FAILED } from "./worker.ts";

export type RenderOptions = {
  /** How long the render itself may take (default 300 s); a render of many samples needs more. */
  timeoutMs?: number;
};
/** `folder` holds passes.json (the record), one file per pass and, with a beauty pass, beauty.png for people. */
export type RenderResult = { folder: string; record: RenderRecord };

/**
 * Render a request. The result is in `physical/<id>/` of the project and belongs to the caller, who moves it
 * where it is kept or removes it. A failed or canceled render leaves nothing.
 */
export async function renderToFolder(projectId: string, input: RenderRequest, signal: AbortSignal, { timeoutMs }: RenderOptions = {}): Promise<RenderResult> {
  signal.throwIfAborted();
  const request = checkRequest(input);
  const sceneFolder = await checkedSceneFolder(projectId, request.sceneRevision, signal);
  ensureProjectDirs(projectId);
  const id = newId();
  const attempt = resolveInProject(projectId, `physical/.attempt-${id}`);
  await mkdir(attempt);
  try {
    if (stubSwitchedOn("RENDERISM_PHYSICAL_STUB")) await renderStandIn(request, sceneFolder, attempt, signal);
    else await physicalWorker().render({ ...request, sceneFolder, outputFolder: attempt }, { signal, timeoutMs });
    const record = await readResult(attempt, request);
    signal.throwIfAborted();
    const folder = resolveInProject(projectId, `physical/${id}`);
    await rename(attempt, folder);
    return { folder, record };
  } finally {
    await rm(attempt, { recursive: true, force: true });
  }
}

function checkRequest(input: unknown): RenderRequest {
  const parsed = renderRequestSchema.safeParse(input);
  if (parsed.success) return parsed.data;
  const problems = parsed.error.issues.map(({ path, message }) => (path.length ? `${path.join(".")}: ${message}` : message));
  throw new FailureWithReason(`the render was refused: ${problems.join("; ")}`, RENDER_FAILED);
}

/** The scenes this process has read and found whole. A published revision never changes, so once is enough. */
const checked = new Set<string>();

async function checkedSceneFolder(projectId: string, revision: string, signal: AbortSignal): Promise<string> {
  const folder = resolveInProject(projectId, `scenes/${revision}`);
  if (checked.has(folder) && existsSync(join(folder, SCENE_JSON))) return folder;
  if (!(await publishedScene(projectId, revision, { signal }))) throw notPublished(projectId, revision);
  checked.add(folder);
  return folder;
}

function notPublished(projectId: string, revision: string): FailureWithReason {
  const elsewhere = SCENE_REVISION.test(revision)
    && listProjects().some(({ id }) => id !== projectId && existsSync(resolveInProject(id, `scenes/${revision}/${SCENE_JSON}`)));
  return new FailureWithReason(
    elsewhere ? `the scene revision ${revision} belongs to another project` : `the scene revision ${revision} is not published in this project`,
    "The 3D model of this view is not in the project. Add the model file again, then try once more.",
  );
}

/** The record of a finished render, once every pass that was asked for is there at its full size. */
async function readResult(folder: string, request: RenderRequest): Promise<RenderRecord> {
  const incomplete = (what: string) => new FailureWithReason(`the render came back incomplete: ${what}`, RENDER_FAILED);
  let record: RenderRecord;
  try {
    record = renderRecordSchema.parse(JSON.parse(await readFile(join(folder, "passes.json"), "utf8")));
  } catch (error) {
    throw incomplete(`passes.json: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (record.width !== request.width || record.height !== request.height) throw incomplete(`it is ${record.width} × ${record.height}`);
  for (const name of [...(request.integrator === "path" ? ["beauty"] : []), ...(request.aovs ?? [])]) {
    if (!record.passes[name]) throw incomplete(`there is no ${name} pass`);
  }
  for (const [name, { file, dtype, channels }] of Object.entries(record.passes)) {
    const expected = record.width * record.height * channels * PASS_BYTES[dtype];
    const size = await stat(join(folder, file)).then((s) => s.size, () => 0);
    if (size !== expected) throw incomplete(`the ${name} pass has ${size} bytes, ${expected} expected`);
  }
  return record;
}
