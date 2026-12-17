// Issue #32: what starts the import of a SketchUp file, what stops it and what it leaves behind, with
// small files (fixtures/make-small-models.mjs says what is in them) in a real Blender. The contract is in
// skp-import.test.ts. Beside it:
//
// - What SketchUp hides is not imported and is counted under `skipped`.
// - A project that has a scene already keeps it as it is: the job fails with a plain reason and registers
//   nothing. A scene file with no object in it, as scene_info makes one, is not a scene yet.
// - A job that fails or is stopped leaves nothing in the project: no scene, no record, no other file. Its
//   reason is in plain words, the same kinds as for the materials (packages/skp/src/refusals.ts).
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { after, test } from "node:test";
import { NOT_SKETCHUP, DAMAGED, OLDER_FORMAT, skpHeader, smallSkp } from "../../skp/test/support/skp-files.ts";
import { HOUSE, PROBE, sharp, smallModel, temporaryData, type ImportRecord } from "./support/skp-import.ts";

const { remove } = temporaryData();
const core = await import("@renderism/core");
const blender = await import("../src/index.ts");
blender.registerBlenderJobs();
after(async () => {
  await blender.blenderWorker().stop();
  core.closeDb();
  remove();
});

const project = () => core.createProject({ title: "Import" }).id;
const add = (projectId: string, bytes: Uint8Array, filename = "house.skp") => core.saveInput(projectId, { filename, mime: "", bytes });
function start(input: ReturnType<typeof add>) {
  const job = blender.startSkpImport(input);
  assert.ok(job, "a job is started");
  return job;
}
const run = (input: ReturnType<typeof add>) => core.waitForJob(start(input).id);
const records = (projectId: string) => core.listArtifactsOfKind(projectId, "scene_import");
const recordOf = (projectId: string) => {
  const [artifact] = records(projectId);
  assert.ok(artifact, "the import is registered");
  return JSON.parse(readFileSync(core.resolveInProject(projectId, artifact.relPath), "utf8")) as ImportRecord;
};
/** Every file and folder in the project. */
const contentsOf = (projectId: string) => readdirSync(core.projectDir(projectId), { recursive: true, encoding: "utf8" }).sort();
const namesIn = async (projectId: string) => (await blender.sceneInfo(projectId)).objects.map((object) => object.name).sort();
const ADD_MARKER = `bpy.context.scene.collection.objects.link(bpy.data.objects.new("made by hand", None))`;

function assertPlainReason(reason: string | null | undefined) {
  assert.match(reason ?? "", /^[A-Z].{14,}[.!]$/s, "the reason is a sentence");
  assert.notEqual(reason, core.GENERAL_REASON);
  assert.doesNotMatch(reason ?? "", /ENOENT|inputs\/|scene\/|\.blend\b|Traceback|Error:/, "in plain words");
}

test("an added SketchUp file starts one job with its path and name, whatever the case of its extension; any other file starts none", async () => {
  const id = project();
  for (const filename of ["house.ifc", "street.jpg", "house.skp.txt"]) assert.equal(blender.startSkpImport(add(id, smallModel("one-box"), filename)), null, filename);
  assert.deepEqual(core.listJobs(id), []);
  const input = add(id, smallModel("one-box"), "HOUSE.SKP");
  const job = start(input);
  assert.deepEqual([job.type, job.payload], ["blender.import", { source: input.relPath, label: "HOUSE.SKP" }]);
  assert.equal((await core.waitForJob(job.id)).status, "succeeded");
  assert.equal(core.listJobs(id).filter((other) => other.type === "blender.import").length, 1);
});

let gardenRoom: Promise<string> | undefined;
/** A project with the garden room in its scene. */
const garden = () => (gardenRoom ??= (async () => {
  const id = project();
  const job = await run(add(id, smallModel("garden-room")));
  assert.equal(job.status, "succeeded", job.error ?? "");
  return id;
})());

test("the record names every saved scene, in perspective or parallel, with the tags it hides, and counts the hidden group as skipped", async () => {
  const id = await garden();
  const { counts, cameras, skipped } = recordOf(id);
  assert.deepEqual(counts, { objects: 4, materials: 3, cameras: 2 });
  assert.deepEqual(cameras.map(({ name, projection, hiddenTags }) => ({ name, projection, hiddenTags })), [
    { name: "Street", projection: "perspective", hiddenTags: [] },
    { name: "Grundriß / Plan", projection: "parallel", hiddenTags: ["Garden"] },
  ]);
  assert.ok(Math.abs(cameras[0]!.fovDeg! - 50) < 0.01, `angle ${cameras[0]!.fovDeg}`);
  assert.ok(Math.abs(cameras[1]!.heightM! - 10) < 0.01, `height ${cameras[1]!.heightM}`);
  // Each is found in Blender by its recorded name, also "Street", which a group of the model is called too.
  assert.deepEqual((await blender.sceneInfo(id)).cameras.sort(), cameras.map((camera) => camera.object).sort());
  const hidden = skipped.filter(({ what, why }) => /hidden/i.test(`${what} ${why}`));
  assert.deepEqual(hidden.map((entry) => entry.count), [1], JSON.stringify(skipped));
});

test("groups, nested components and loose faces arrive at their place, with their tag and material; the hidden group does not", async () => {
  const id = await garden();
  const result = await blender.sceneExec(id, { save: false, code: `${PROBE}
print(json.dumps(sorted(([base(o.name), base(o.parent.name) if o.parent else None, o.users_collection[0].name, sorted({o.data.materials[p.material_index].name for p in o.data.polygons}), [[round(v, 2) + 0 for v in corner] for corner in box([o])]] for o in bpy.context.scene.objects if o.type == "MESH"), key=lambda row: (row[4], row[0]))))` });
  assert.equal(result.ok, true, result.error);
  const found = JSON.parse(result.stdout) as [string, string | null, string, string[], [number[], number[]]][];
  const [ground, ...placed] = found;
  // The ground is drawn outside any group, so its object has no name in the file. It is painted on one side.
  assert.deepEqual([ground![1], ground![2], ground![3].includes("Grass"), ground![4]], [null, "Garden", true, [[0, -3, 0], [7, 5, 0]]]);
  assert.deepEqual(placed.map(([name, parent, tag, materials, at]) => [name, parent, tag, materials.includes(name === "Bench" ? "Oak" : "Render"), at]), [
    ["Terrace", null, "Garden", true, [[1, -2, 0], [5, 0, 0.1]]],
    ["Street", null, "House", true, [[1, 1, 0], [5, 4, 2.5]]],
    ["Bench", "Terrace", "Garden", true, [[1.2, -1.5, 0.1], [2.8, -1.1, 0.55]]],
    ["Bench", "Terrace", "Garden", true, [[3.2, -1.5, 0.1], [4.8, -1.1, 0.55]]],
  ]);
});

test("a parallel scene is a parallel camera that shows its height in metres in a picture of any shape, from above with the model's y upwards", async () => {
  const id = await garden();
  const { object } = recordOf(id).cameras[1]!;
  const result = await blender.sceneExec(id, { save: false, code: `${PROBE}
o = bpy.context.scene.objects[${JSON.stringify(object)}]
turn = o.matrix_world.to_3x3().normalized()
graph = bpy.context.evaluated_depsgraph_get()
print(json.dumps({"type": o.data.type, "heights": [round(2 / o.calc_matrix_camera(graph, x=x, y=y)[1][1], 3) for x, y in ((512, 512), (1600, 900), (900, 1600))],
  "axes": [[round(v) + 0 for v in turn @ Vector(axis)] for axis in ((0, 0, -1), (0, 1, 0))], "at": [round(v, 2) for v in o.matrix_world.translation]}))` });
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(JSON.parse(result.stdout), { type: "ORTHO", heights: [10, 10, 10], axes: [[0, 0, -1], [0, 1, 0]], at: [3, 2.5, 20] });
});

test("a preview through a parallel scene is parallel: the ground fills its part of a view 10 m high", async () => {
  const id = await garden();
  const { object } = recordOf(id).cameras[1]!;
  const { relPath } = await blender.scenePreview(id, { camera: object, mode: "clay", width: 800, height: 400 });
  const { data, info } = await sharp(core.resolveInProject(id, relPath)).greyscale().raw().toBuffer({ resolveWithObject: true });
  // The picture is 20 x 10 m around (3, 2.5). Everything that is not the colour of its corner is the model.
  const model: [number, number][] = [];
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) if (Math.abs(data[(y * info.width + x) * info.channels] - data[0]) > 12) model.push([x, y]);
  const edges = [0, 1].flatMap((i) => [Math.min(...model.map((at) => at[i]!)), Math.max(...model.map((at) => at[i]!))]);
  // At 40 pixels a metre the ground goes from x = 0 to 7, and from y = 5 down to the picture's lower edge at -2.5.
  for (const [i, expected] of [280, 560, 100, 400].entries()) assert.ok(Math.abs(edges[i]! - expected) <= 6, `edges at ${edges}, expected 280, 560, 100, 400`);
});

test("a file without saved scenes is imported, and its record says there are none", async () => {
  const id = project();
  const job = await run(add(id, smallModel("one-box")));
  assert.equal(job.status, "succeeded", job.error ?? "");
  const { counts, cameras } = recordOf(id);
  assert.deepEqual([counts, cameras], [{ objects: 1, materials: 0, cameras: 0 }, []]);
  const info = await blender.sceneInfo(id);
  assert.deepEqual([info.cameras, info.bounds], [[], { min: [0, 0, 0], max: [2, 2, 2] }]);
});

test("a scene the project already has is not changed: the import fails with a plain reason and registers nothing", async () => {
  const id = project();
  assert.equal((await blender.sceneExec(id, { code: ADD_MARKER })).ok, true);
  const before = readFileSync(core.resolveInProject(id, blender.SCENE_FILE));
  const input = add(id, smallModel("garden-room"));
  const files = contentsOf(id);
  const job = await run(input);
  assert.equal(job.status, "failed");
  assertPlainReason(job.reason);
  assert.match(job.reason!, /already/i);
  assert.deepEqual(core.listArtifacts(id), []);
  assert.deepEqual(contentsOf(id), files);
  assert.ok(before.equals(readFileSync(core.resolveInProject(id, blender.SCENE_FILE))), "the scene file is as it was");
  assert.deepEqual(await namesIn(id), ["made by hand"]);
});

test("a second SketchUp file leaves the scene of the first as it is", async () => {
  const id = project();
  assert.equal((await run(add(id, smallModel("one-box"), "first.skp"))).status, "succeeded");
  const first = await namesIn(id);
  assert.equal((await run(add(id, smallModel("garden-room"), "second.skp"))).status, "failed");
  assert.deepEqual(await namesIn(id), first);
  assert.equal(records(id).length, 1);
});

test("what a scene script makes while a file is being imported is not lost", async () => {
  const id = project();
  const job = start(add(id, smallModel("garden-room")));
  const script = await blender.sceneExec(id, { code: ADD_MARKER });
  assert.equal(script.ok, true, script.error);
  await core.waitForJob(job.id);
  assert.ok((await namesIn(id)).includes("made by hand"));
});

test("a scene file with nothing in it, as looking at the scene makes one, does not stop the import", async () => {
  const id = project();
  assert.equal((await blender.sceneInfo(id)).object_count, 0);
  const job = await run(add(id, smallModel("one-box")));
  assert.equal(job.status, "succeeded", job.error ?? "");
  assert.equal((await blender.sceneInfo(id)).object_count, 1);
});

for (const [what, bytes, says] of [
  ["a text file renamed to .skp", () => Buffer.from("Notes about the house."), NOT_SKETCHUP],
  ["a truncated copy of the fixture", () => readFileSync(HOUSE).subarray(0, 2_000_000), DAMAGED],
  ["a file of SketchUp 2020", () => Buffer.concat([skpHeader("20.0.363"), Buffer.alloc(500, 7)]), OLDER_FORMAT],
  ["a file that has materials but no geometry", () => smallSkp(), /./],
  ["an archive with an entry named ../x", () => smallSkp({ name: "../x", data: "outside" }), /./],
] as const) {
  test(`${what}: the import fails with a plain reason and leaves nothing behind`, async () => {
    const id = project();
    const input = add(id, bytes());
    const before = contentsOf(id);
    const job = await run(input);
    assert.equal(job.status, "failed");
    assertPlainReason(job.reason);
    assert.match(job.reason!, says);
    assert.deepEqual(core.listArtifacts(id), []);
    assert.deepEqual(contentsOf(id), before);
  });
}

test("after a file that could not be read, a good one is imported", async () => {
  const id = project();
  assert.equal((await run(add(id, Buffer.from("Notes."), "notes.skp"))).status, "failed");
  const job = await run(add(id, smallModel("one-box")));
  assert.equal(job.status, "succeeded", job.error ?? "");
});

test("a file that was removed from the project before the job ran: the import fails with a plain reason", async () => {
  const id = project();
  const before = contentsOf(id);
  const input = add(id, smallModel("one-box"));
  const queued = start(input);
  core.deleteInput(input.id);
  const job = await core.waitForJob(queued.id);
  assert.equal(job.status, "failed");
  assertPlainReason(job.reason);
  assert.doesNotMatch(job.reason!, DAMAGED, "the file was not damaged");
  assert.deepEqual(core.listArtifacts(id), []);
  assert.deepEqual(contentsOf(id), before);
});

/** Start the import of the house, which takes some seconds, and wait until it runs. */
async function running(projectId: string) {
  const job = start(add(projectId, readFileSync(HOUSE)));
  while (core.getJob(job.id)!.status === "queued") await new Promise((done) => setTimeout(done, 5));
  await new Promise((done) => setTimeout(done, 300));
  assert.equal(core.getJob(job.id)!.status, "running");
  return job;
}

test("an import that is stopped leaves nothing behind, and the next one works", async () => {
  const id = project();
  const job = await running(id);
  core.cancelJob(job.id);
  assert.equal((await core.waitForJob(job.id)).status, "canceled");
  assert.deepEqual(core.listArtifacts(id), []);
  assert.deepEqual(contentsOf(id).filter((name) => !name.startsWith("inputs")), contentsOf(project()).filter((name) => !name.startsWith("inputs")));
  assert.equal((await run(add(id, smallModel("one-box")))).status, "succeeded");
});

test("a project deleted while its file is imported stays deleted, and another project's file is imported next", async () => {
  const [gone, other] = [project(), project()];
  await running(gone);
  await core.deleteProject(gone);
  assert.equal((await run(add(other, smallModel("one-box")))).status, "succeeded");
  assert.deepEqual(core.listArtifacts(gone), []);
  assert.equal(existsSync(core.projectDir(gone)), false, "its folder is not back");
});
