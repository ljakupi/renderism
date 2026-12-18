// Issue #31 (S3 · Model audit and "what's in your file"): what the app knows about the SketchUp files of a
// project, for the panel and for the assistant alike.
//
//   modelFiles(projectId) -> ModelFile[]     one for each .skp that is in the project now, in the order they were added
//   ModelFile = { inputId, filename, source,          `source` is the file's relPath
//     surfaces: { status: "reading" } | { status: "failed", reason }
//             | { status: "read", version, thumbnail, materials, tags },     as the "materials" list has them
//     geometry: { status: "reading" } | { status: "failed", reason }
//             | { status: "read", scenes: string[], site: { ground, neighbours } | null } }
//
// `surfaces` comes from the job "skp.materials" and its artifact, `geometry` from "blender.import" and its record, each
// matched to its file by `meta.source`. `scenes` are the names as in SketchUp. The record of an import has `site` from
// now on (packages/skp/test/site-context.test.ts); a record made before has none: null. `reason` is the job's
// reason in plain words; a file that was never read, whose reading was stopped, or whose stored list can no longer be
// opened, has one too.
//
// Since #152 a file is read by "scene.import" instead of "blender.import". `geometry` follows that job: reading while
// it is queued or running, its own reason when it failed, the reason of a reading that was stopped when it was
// cancelled. When it succeeded it is neither failed nor still reading; if scenes are told then, they are the file's.
// A file has `unreadable: true` when the newest job of both readers, "skp.materials" and "scene.import", failed on it;
// otherwise it has no such field.
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { after, test, type TestContext } from "node:test";
import { NOT_SKETCHUP, smallSkp } from "../../skp/test/support/skp-files.ts";
import { PATIENT } from "../../skp/test/support/skp-scene.ts";
import { houseWithScene } from "../../skp/test/support/skp-writer.ts";
import { HOUSE, temporaryData } from "./support/skp-import.ts";

const { remove } = temporaryData();
const core = await import("@renderism/core");
const skp = await import("../../skp/src/index.ts");
const scene = await import("../../scene/src/index.ts");
const blender = await import("../src/index.ts");
skp.registerSkpJobs();
after(async () => {
  await blender.blenderWorker().stop();
  core.closeDb();
  remove();
});

const project = () => core.createProject({ title: "Files" }).id;
const add = (projectId: string, bytes: Uint8Array = smallSkp(), filename = "house.skp") => core.saveInput(projectId, { filename, mime: "", bytes });
const SENTENCE = /^[A-Z].{14,}[.!]$/s;

/** The record of an import, as the job leaves it. */
function record(projectId: string, source: string, sceneNames: string[], site?: { ground: boolean; neighbours: boolean }) {
  core.ensureProjectDirs(projectId);
  const relPath = `scene/import-${core.newId().slice(0, 8)}.json`;
  const cameras = sceneNames.map((name, i) => ({ name, object: `Camera ${i}`, projection: "perspective", fovDeg: 35, hiddenTags: [] }));
  writeFileSync(core.resolveInProject(projectId, relPath), JSON.stringify({ source, counts: { objects: 1, materials: 1, cameras: cameras.length }, cameras, skipped: [], ...(site ? { site } : {}) }));
  core.addArtifact({ projectId, kind: "scene_import", relPath, label: "house.skp", meta: { source } });
}

test("fixture: after its import there are 27 materials, the 4 tag colours apart from them, the scene \"Scene 1\" and what stands round the house", async () => {
  const id = project();
  blender.registerBlenderJobs();
  const input = add(id, readFileSync(HOUSE), "modern-house-furnished.skp");
  for (const job of [skp.startSkpMaterials(input), blender.startSkpImport(input)]) {
    const done = await core.waitForJob(job!.id);
    assert.equal(done.status, "succeeded", done.error ?? "");
  }
  const [file, ...more] = blender.modelFiles(id);
  assert.equal(more.length, 0);
  assert.deepEqual([file!.inputId, file!.filename, file!.source], [input.id, "modern-house-furnished.skp", input.relPath]);
  const { surfaces, geometry } = file!;
  assert.ok(surfaces.status === "read");
  assert.equal(surfaces.version, "26.2.0");
  assert.equal(surfaces.materials.length, 27);
  assert.deepEqual(surfaces.tags.map((tag) => tag.name).sort(), ["1st floor", "2nd floor", "Layer0", "roof"]);
  for (const image of [surfaces.thumbnail!, ...surfaces.materials.flatMap((material) => (material.texture ? [material.texture.file] : []))]) {
    assert.ok(existsSync(core.resolveInProject(id, image)), `${image} is a file of the project`);
  }
  assert.deepEqual(geometry, { status: "read", scenes: ["Scene 1"], site: { ground: false, neighbours: false } });
});

test("while a file is read it says so, and afterwards what was found", async (t) => {
  const id = project();
  let end = () => {};
  const ended = new Promise<void>((done) => (end = done));
  core.registerJobHandler("blender.import", () => ended);
  t.after(end); // a test that fails here must not hold up the next one
  const input = add(id);
  const reading = skp.startSkpMaterials(input)!;
  const importing = blender.startSkpImport(input)!;
  const [before] = blender.modelFiles(id);
  assert.deepEqual([before!.surfaces, before!.geometry], [{ status: "reading" }, { status: "reading" }]);

  assert.equal((await core.waitForJob(reading.id)).status, "succeeded");
  const [between] = blender.modelFiles(id);
  assert.deepEqual([between!.surfaces.status, between!.geometry.status], ["read", "reading"], "the materials do not wait for the geometry");

  record(id, input.relPath, ["Street", "Grundriß / Plan"], { ground: true, neighbours: false });
  end();
  await core.waitForJob(importing.id);
  assert.deepEqual(blender.modelFiles(id)[0]!.geometry, { status: "read", scenes: ["Street", "Grundriß / Plan"], site: { ground: true, neighbours: false } });
});

test("a file that could not be read has the reason its job gives", async () => {
  const id = project();
  core.registerJobHandler("blender.import", async () => {
    throw new core.FailureWithReason("no scene", "This project already has a 3D scene, and it was left as it is.");
  });
  const input = add(id, Buffer.from("Notes about the house."));
  for (const job of [skp.startSkpMaterials(input), blender.startSkpImport(input)]) await core.waitForJob(job!.id);
  const { surfaces, geometry } = blender.modelFiles(id)[0]!;
  assert.ok(surfaces.status === "failed");
  assert.match(surfaces.reason, NOT_SKETCHUP);
  assert.deepEqual(geometry, { status: "failed", reason: "This project already has a 3D scene, and it was left as it is." });
});

test("a file that was added before files were read has no list, and a sentence says so", () => {
  const id = project();
  add(id);
  for (const part of [blender.modelFiles(id)[0]!.surfaces, blender.modelFiles(id)[0]!.geometry]) {
    assert.ok(part.status === "failed");
    assert.match(part.reason, SENTENCE);
  }
});

test("a file whose import was recorded before the surroundings were looked at has its scenes, and nothing is said of the site", () => {
  const id = project();
  const input = add(id);
  record(id, input.relPath, ["Street"]);
  assert.deepEqual(blender.modelFiles(id)[0]!.geometry, { status: "read", scenes: ["Street"], site: null });
});

test("each file has its own contents, a removed one is gone, and files of other kinds are not listed", async () => {
  const id = project();
  const [first, second] = [add(id, smallSkp(), "first.skp"), add(id, smallSkp(), "SECOND.SKP")];
  add(id, Buffer.from("ISO-10303-21;"), "house.ifc");
  record(id, second.relPath, ["Of the second"]);
  await core.waitForJob(skp.startSkpMaterials(first)!.id);
  const files = blender.modelFiles(id);
  assert.deepEqual(files.map((file) => [file.filename, file.surfaces.status, file.geometry.status]), [["first.skp", "read", "failed"], ["SECOND.SKP", "failed", "read"]]);
  core.deleteInput(first.id);
  assert.deepEqual(blender.modelFiles(id).map((file) => file.filename), ["SECOND.SKP"]);
});

test("a project with hundreds of newer renders still knows what is in its file", async () => {
  const id = project();
  const input = add(id);
  await core.waitForJob(skp.startSkpMaterials(input)!.id);
  record(id, input.relPath, ["Street"]);
  for (let i = 0; i < 250; i++) core.addArtifact({ projectId: id, kind: "render", relPath: `renders/${i}.png` });
  const [file] = blender.modelFiles(id);
  assert.deepEqual([file!.surfaces.status, file!.geometry.status], ["read", "read"]);
});

/** A part that could not be read: a sentence for the architect, without paths or a program's words. */
function assertFailedPlainly(part: { status: string; reason?: string }, what: string) {
  assert.equal(part.status, "failed", what);
  assert.match(part.reason ?? "", SENTENCE, what);
  assert.doesNotMatch(part.reason ?? "", /ENOENT|JSON|undefined|\.json\b|\w\/\w/, what);
}

test("a reading and an import that were stopped are told with a reason, not as still going on or as nothing found", async (t) => {
  const id = project();
  let end = () => {};
  const ended = new Promise<void>((done) => (end = done));
  t.after(end);
  for (const type of ["skp.materials", "blender.import"]) core.registerJobHandler(type, () => ended);
  t.after(() => skp.registerSkpJobs());
  const input = add(id);
  const jobs = [skp.startSkpMaterials(input)!, blender.startSkpImport(input)!];
  for (const job of jobs) core.cancelJob(job.id);
  end();
  for (const job of jobs) assert.equal((await core.waitForJob(job.id)).status, "canceled");
  const [file] = blender.modelFiles(id);
  assertFailedPlainly(file!.surfaces, "surfaces");
  assertFailedPlainly(file!.geometry, "geometry");
});

for (const [what, spoil] of [
  ["is gone", (path: string) => rmSync(path)],
  ["is cut off", (path: string) => writeFileSync(path, readFileSync(path, "utf8").slice(0, 20))],
  ["holds something else", (path: string) => writeFileSync(path, "{}")],
] as const) {
  test(`a stored list that ${what} is told with a reason, and the project's other file is still told of`, async () => {
    const id = project();
    const [spoilt, whole] = [add(id), add(id)];
    for (const input of [spoilt, whole]) {
      assert.equal((await core.waitForJob(skp.startSkpMaterials(input)!.id)).status, "succeeded");
      record(id, input.relPath, ["Street"]);
    }
    for (const artifact of core.listArtifacts(id)) if (artifact.meta.source === spoilt.relPath) spoil(core.resolveInProject(id, artifact.relPath));
    const [first, second] = blender.modelFiles(id);
    assertFailedPlainly(first!.surfaces, "surfaces");
    assertFailedPlainly(first!.geometry, "geometry");
    assert.deepEqual([second!.surfaces.status, second!.geometry.status], ["read", "read"]);
  });
}

// ---------------------------------------------------------------------------------------------
// Issue #152: a file that is read by scene.import

/** A "scene.import" that goes on until `end` is called, or the test is over. */
function heldSceneImports(t: TestContext): () => void {
  let end = () => {};
  const ended = new Promise<void>((done) => (end = done));
  core.registerJobHandler("scene.import", () => ended);
  t.after(end);
  return end;
}
const importScene = ({ projectId, relPath, filename }: ReturnType<typeof add>) => core.enqueueJob({ projectId, type: "scene.import", payload: { source: relPath, label: filename } });

test("while scene.import of a file is queued or running, its saved scenes are being read", async (t) => {
  const id = project();
  const end = heldSceneImports(t);
  const jobs = [importScene(add(id)), importScene(add(id))];
  await new Promise((done) => setImmediate(done));
  assert.deepEqual(jobs.map((job) => core.getJob(job.id)!.status), ["running", "queued"]);
  assert.deepEqual(blender.modelFiles(id).map(({ geometry }) => geometry), [{ status: "reading" }, { status: "reading" }]);
  end();
  for (const job of jobs) await core.waitForJob(job.id);
});

test("a scene.import that was cancelled is told with the same reason as a reading of the materials that was", async (t) => {
  const id = project();
  const end = heldSceneImports(t);
  core.registerJobHandler("skp.materials", () => new Promise<void>((done) => t.after(() => done())));
  t.after(() => skp.registerSkpJobs());
  const input = add(id);
  const [materials, scene] = [skp.startSkpMaterials(input)!, importScene(input)];
  core.cancelJob(materials.id);
  core.cancelJob(scene.id);
  end();
  assert.deepEqual([core.getJob(materials.id)!.status, (await core.waitForJob(scene.id)).status], ["canceled", "canceled"]);
  const { surfaces, geometry } = blender.modelFiles(id)[0]!;
  assertFailedPlainly(geometry, "geometry");
  assert.deepEqual(geometry, surfaces);
});

test("regression guard: a scene.import that failed is told with the job's own reason", async () => {
  const id = project();
  core.registerJobHandler("scene.import", async () => {
    throw new core.FailureWithReason("too large", "The file has more in it than can be read here.");
  });
  assert.equal((await core.waitForJob(importScene(add(id)).id)).status, "failed");
  assert.deepEqual(blender.modelFiles(id)[0]!.geometry, { status: "failed", reason: "The file has more in it than can be read here." });
});

test("a file whose scene.import succeeded is told neither as failed nor as still being read, and no other scenes than its own are named", PATIENT, async () => {
  const id = project();
  skp.registerSkpJobs();
  scene.registerSceneJobs();
  const job = scene.startSceneImport(add(id, houseWithScene("Street")));
  assert.ok(job, "there is a reader for .skp");
  assert.equal((await core.waitForJob(job.id)).status, "succeeded");
  const geometry = blender.modelFiles(id)[0]!.geometry as { status: string; scenes?: string[] };
  assert.ok(!["failed", "reading"].includes(geometry.status), JSON.stringify(geometry));
  assert.deepEqual(geometry.scenes ?? ["Street"], ["Street"]);
});

type Outcome = "failed" | "canceled" | "succeeded";
/** Runs the readers on a new file, one job after the other, each with the outcome given, and tells what is known of the file then. */
async function readWith(t: TestContext, runs: [type: "skp.materials" | "scene.import", outcome: Outcome][]) {
  t.after(() => skp.registerSkpJobs());
  const input = add(project());
  for (const [type, outcome] of runs) {
    core.registerJobHandler(type, async () => {
      if (outcome === "failed") throw new core.FailureWithReason(type, `The reader ${type} could not read this file.`);
    });
    const job = core.enqueueJob({ projectId: input.projectId, type, payload: { source: input.relPath, label: input.filename } });
    if (outcome === "canceled") core.cancelJob(job.id);
    assert.equal((await core.waitForJob(job.id)).status, outcome);
    await new Promise((done) => setTimeout(done, 5)); // which job is the newest goes by the millisecond
  }
  return blender.modelFiles(input.projectId)[0]!;
}

test("a file that both readers failed on is marked as unreadable, also when an earlier reading of it had succeeded", async (t) => {
  assert.equal((await readWith(t, [["skp.materials", "failed"], ["scene.import", "failed"]])).unreadable, true);
  assert.equal((await readWith(t, [["scene.import", "succeeded"], ["skp.materials", "failed"], ["scene.import", "failed"]])).unreadable, true);
});

for (const [what, runs] of [
  ["only its materials failed", [["skp.materials", "failed"], ["scene.import", "succeeded"]]],
  ["only its scene failed", [["skp.materials", "succeeded"], ["scene.import", "failed"]]],
  ["its materials failed and nothing has read its scene", [["skp.materials", "failed"]]],
  ["its materials failed and its scene import was cancelled", [["skp.materials", "failed"], ["scene.import", "canceled"]]],
  ["its scene failed and the reading of its materials was cancelled", [["skp.materials", "canceled"], ["scene.import", "failed"]]],
  ["both failed and a later scene import succeeded", [["skp.materials", "failed"], ["scene.import", "failed"], ["scene.import", "succeeded"]]],
  ["both failed and a later reading of its materials succeeded", [["skp.materials", "failed"], ["scene.import", "failed"], ["skp.materials", "succeeded"]]],
] as [string, Parameters<typeof readWith>[1]][]) {
  test(`a file is not marked as unreadable when ${what}`, async (t) => {
    assert.ok(!("unreadable" in (await readWith(t, runs))));
  });
}

test("a file that was read, and whose materials record and published scene are both damaged later, is not marked as unreadable: each has its own reason", PATIENT, async () => {
  const id = project();
  skp.registerSkpJobs();
  scene.registerSceneJobs();
  const input = add(id, houseWithScene("Street"));
  for (const job of [skp.startSkpMaterials(input), scene.startSceneImport(input)]) assert.equal((await core.waitForJob(job!.id)).status, "succeeded");
  const [materials, revision] = ["materials", "scene_revision"].map((kind) => core.listArtifactsOfKind(id, kind)[0]!);
  writeFileSync(core.resolveInProject(id, materials!.relPath), "{");
  writeFileSync(core.resolveInProject(id, `scenes/${String(revision!.meta.sceneRevision)}/scene.json`), "{");
  const file = blender.modelFiles(id)[0]!;
  assertFailedPlainly(file.surfaces, "surfaces");
  assertFailedPlainly(file.geometry, "geometry");
  assert.notDeepEqual(file.surfaces, file.geometry);
  assert.ok(!("unreadable" in file));
});
