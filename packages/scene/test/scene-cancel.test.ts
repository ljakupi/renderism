// Issue #173: the scene check can be cancelled while it scans. readScene(folder, { signal }) checks the
// signal before each chunk of scene.bin and stops with a cancellation (an AbortError, not a
// SceneFailure); scene.import passes the job's signal to it, and publishedScene passes one through.
// The large scene.bin is a sparse file of zeros (support/scene-files.ts, largeSparseScene): valid, and
// slow to check in full, so a cancel that waits for the whole scan is seen as one that comes too late.
import assert from "node:assert/strict";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { after, test } from "node:test";
import {
  BROKEN, buildScene, cubeMesh, cubeScene, gate, IDENTITY, largeSparseScene, mockAdapter, skpFile, temporaryData, temporaryFolder,
  writeLargeSparseSceneFolder, writeSceneFolder, type SceneFiles, type SceneJson,
} from "./support/scene-files.ts";

const { remove } = temporaryData();
const core = await import("@renderism/core");
const folders: string[] = [];
after(() => {
  core.closeDb();
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
  remove();
});
const load = () => import("../src/index.ts");

let ready: Promise<Awaited<ReturnType<typeof load>>> | undefined;
const setup = () => (ready ??= (async () => {
  const scene = await load();
  scene.registerSceneJobs();
  scene.registerSceneAdapter(mockAdapter({ kind: "sketchup", sceneRevision: scene.sceneRevision }));
  return scene;
})());

const project = () => core.createProject({ title: "Cancel" }).id;
const add = (projectId: string, bytes: Uint8Array, filename: string) => core.saveInput(projectId, { filename, mime: "", bytes });
const scenesFolder = (projectId: string) => {
  const dir = core.resolveInProject(projectId, "scenes");
  return existsSync(dir) ? readdirSync(dir).sort() : [];
};

function folderWith(scene: SceneFiles) {
  const folder = temporaryFolder();
  folders.push(folder);
  writeSceneFolder(folder, scene);
  return folder;
}
function largeFolder() {
  const folder = temporaryFolder();
  folders.push(folder);
  writeLargeSparseSceneFolder(folder, largeSparseScene());
  return folder;
}

/** A cancellation, as the queue and the callers see it: an AbortError, and not a refusal of the scene. */
function isCancellation(error: unknown) {
  assert.ok(error instanceof Error || error instanceof DOMException, `rejected with an error: ${String(error)}`);
  assert.equal(error.name, "AbortError", `rejected as a cancellation, not with ${error.name}: ${error.message}`);
  assert.equal(core.reasonOf(error), undefined, "a cancellation has no reason for the architect");
  return true;
}

/**
 * How long a cancel may take: one chunk's time, which the issue puts well under a second. On a busy
 * machine one chunk takes longer, so the limit is the larger of one second and the time readScene
 * takes to check a scene of 12 MiB of positions and 8 MiB of uvs (about two chunks of 12 MiB). Either
 * is a small part of the time the large scene takes to check in full.
 */
let limit: Promise<number> | undefined;
const cancelLimitMs = () => (limit ??= (async () => {
  const { readScene } = await load();
  const vertices = (12 * 1024 * 1024) / 12;
  const { json } = largeSparseScene();
  let size = 0;
  const place = (length: number) => ({ offset: (size += length) - length, length });
  const calibration: SceneJson = {
    ...json,
    meshes: [{ id: "mesh-0", name: "Block", vertices, triangles: 1, buffers: { positions: place(12 * vertices), uvs: place(8 * vertices), indices: place(12), material: place(4), sourceFace: place(4), side: place(1) } }],
  };
  const folder = temporaryFolder();
  folders.push(folder);
  writeLargeSparseSceneFolder(folder, { json: calibration, binBytes: size });
  const start = performance.now();
  await readScene(folder);
  return Math.max(1000, performance.now() - start);
})());

/** What `promise` settles to, or a rejection once `ms` have passed without it settling. */
async function within<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`${what} took longer than ${Math.round(ms)} ms`)), ms); });
  try {
    return await Promise.race([promise, late]);
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------------------------
// readScene

test("readScene given an already-aborted signal rejects before reading any of scene.bin", async () => {
  const { readScene } = await load();
  // The first value of scene.bin is NaN: reading it would refuse the scene as buffer-invalid.
  const folder = folderWith(BROKEN["a NaN coordinate"]!());
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(readScene(folder, { signal: controller.signal }), isCancellation);
});

test("readScene given an already-aborted signal rejects at once on a large scene.bin", async () => {
  const { readScene } = await load();
  const folder = largeFolder();
  const controller = new AbortController();
  controller.abort();
  const ms = await cancelLimitMs();
  await within(assert.rejects(readScene(folder, { signal: controller.signal }), isCancellation), ms, "rejecting with an aborted signal");
});

test("readScene aborted while it scans a large sparse scene.bin stops with a cancellation within one chunk's time", async () => {
  const { readScene } = await load();
  const folder = largeFolder();
  const ms = await cancelLimitMs();
  const controller = new AbortController();
  const reading = readScene(folder, { signal: controller.signal });
  const outcome = reading.then(() => "read in full", (error: unknown) => error);
  await sleep(300);
  controller.abort();
  const error = await within(outcome, ms, "stopping the scan after the abort");
  isCancellation(error);
});

// Regression guards: what a signal that is never aborted, or no signal, must not change.

test("regression guard: readScene without a signal, with empty options and with a signal never aborted reads the same scene", async () => {
  const { readScene } = await load();
  const folder = folderWith(cubeScene());
  const plain = await readScene(folder);
  assert.deepEqual(await readScene(folder, {}), plain);
  assert.deepEqual(await readScene(folder, { signal: new AbortController().signal }), plain);
  assert.equal(plain.scene.meshes[0]!.vertices, 8);
});

test("regression guard: readScene with a signal never aborted still refuses a broken buffer as buffer-invalid", async () => {
  const { readScene } = await load();
  const folder = folderWith(BROKEN["a side value of 2"]!());
  await assert.rejects(readScene(folder, { signal: new AbortController().signal }), (error: unknown) => {
    assert.ok(error instanceof Error && "code" in error, `refused with a code: ${String(error)}`);
    assert.equal(error.code, "buffer-invalid");
    return true;
  });
});

test("regression guard: readScene with a signal never aborted keeps the hold for a part squashed flat", async () => {
  const { readScene } = await load();
  const folder = folderWith(buildScene({
    meshes: [cubeMesh()],
    occurrences: [{ name: "Wall", parent: null, matrix: IDENTITY, mesh: 0 }, { name: "Stair", parent: null, matrix: new Array(16).fill(0), mesh: 0 }],
  }));
  const { findings } = await readScene(folder, { signal: new AbortController().signal });
  assert.deepEqual(findings.map((f) => [f.code, f.severity]), [["singular-transform", "hold"]]);
});

// ---------------------------------------------------------------------------------------------
// scene.import

test("a scene.import cancelled while readScene scans a large sparse scene.bin ends as cancelled within one chunk's time, with no attempt folder and no artifact", async () => {
  const scene = await setup();
  const ms = await cancelLimitMs();
  const id = project();
  const waiting = gate("large-scan");
  const job = scene.startSceneImport(add(id, skpFile({ do: "large-sparse", gate: "large-scan" }), "tower.skp"));
  assert.ok(job, "a job is started");
  const attempt = await waiting.reached;
  assert.equal(existsSync(attempt), true, "the reader wrote its scene into the attempt folder");
  // The reader has returned: the job goes on to check the scene it wrote.
  await sleep(300);
  core.cancelJob(job.id);
  const ended = await within(core.waitForJob(job.id), ms, "ending the job after the cancel");
  assert.equal(ended.status, "canceled", `the job ends as cancelled, not as ${ended.status}: ${ended.error ?? ""}`);
  assert.equal(ended.reason, null, "a cancel is not a failure with a reason");
  assert.equal(existsSync(attempt), false, "no attempt folder");
  assert.deepEqual(scenesFolder(id), [], "nothing under scenes/");
  assert.deepEqual(core.listArtifactsOfKind(id, "scene_revision"), [], "no scene_revision artifact");
});

// ---------------------------------------------------------------------------------------------
// publishedScene

async function publishedCube() {
  const scene = await setup();
  const id = project();
  const job = scene.startSceneImport(add(id, skpFile({ do: "cube", tag: "cancel-published" }), "house.skp"));
  assert.ok(job, "a job is started");
  const done = await core.waitForJob(job.id);
  assert.equal(done.status, "succeeded", done.error ?? "");
  return { scene, id, revision: (done.result as { sceneRevision: string }).sceneRevision };
}

test("publishedScene passes an aborted signal through to readScene: it rejects with a cancellation", async () => {
  const { scene, id, revision } = await publishedCube();
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(scene.publishedScene(id, revision, { signal: controller.signal }), isCancellation);
});

test("regression guard: publishedScene with a signal never aborted, or none, returns the published scene", async () => {
  const { scene, id, revision } = await publishedCube();
  const plain = await scene.publishedScene(id, revision);
  assert.ok(plain, "the revision is published");
  assert.deepEqual(await scene.publishedScene(id, revision, { signal: new AbortController().signal }), plain);
});
