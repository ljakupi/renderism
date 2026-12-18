// Issue #152: what adding a model file in the app starts. A SketchUp file is read into a scene revision by
// scene.import (packages/skp/test/skp-scene.test.ts has its contract) and its materials by skp.materials;
// Blender is no longer started for it. A model file of a format that no registered reader handles is refused
// at the upload, with the reason adapterFor gives (code "format-unsupported"):
//
//   POST /api/projects/<id>/inputs  with such a file -> 4xx { error: <adapterFor's message> }; nothing is
//                                   stored and no job starts.
//
// The Model card still reads what it reads today: a record that Blender left ("scene_import") is listed.
import "./support/route-loader.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fbxFile, mockAdapter } from "../../../packages/scene/test/support/scene-files.ts";
import { box, newModel } from "../../../packages/skp/test/support/skp-writer.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-scene-upload-"));
process.env.RENDERISM_DATA_DIR = dir;
// Neither Blender nor skppy is there.
process.env.BLENDER_BIN = join(dir, "no-blender");
process.env.RENDERISM_SKPPY_PYTHON = join(dir, "no-python");
const core = await import("@renderism/core");
const scene = await import("@renderism/scene");
const { POST } = await import("../app/api/projects/[id]/inputs/route.ts");
const modelFilesRoute = await import("../app/api/projects/[id]/model-files/route.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
async function upload(projectId: string, name: string, bytes: Uint8Array) {
  const form = new FormData();
  form.append("file", new File([new Uint8Array(bytes)], name));
  const response = await POST(new Request("http://localhost:3100/api/x", { method: "POST", body: form }), ctx(projectId));
  return { status: response.status, body: (await response.json()) as { inputs?: { relPath: string }[]; error?: string } };
}
function oneBox(): Uint8Array {
  const model = newModel();
  model.addGroup("Box", (group) => box(group, [2, 2, 2]));
  return model.toBytes();
}

test("uploading a .skp starts scene.import and skp.materials, and no blender.import; without Blender its scene revision is published", async () => {
  const { id } = core.createProject({ title: "Box" });
  const { status, body } = await upload(id, "box.skp", oneBox());
  assert.equal(status, 201);
  const source = body.inputs?.[0]?.relPath;
  const [imports, materials] = [core.listJobsOfType(id, "scene.import"), core.listJobsOfType(id, "skp.materials")];
  assert.deepEqual(imports.map((job) => job.payload), [{ source, label: "box.skp" }]);
  assert.deepEqual(materials.map((job) => job.payload), [{ source, label: "box.skp" }]);
  assert.deepEqual(core.listJobsOfType(id, "blender.import"), [], "Blender is not started for a new upload");
  for (const job of [...imports, ...materials]) {
    const done = await core.waitForJob(job.id);
    assert.equal(done.status, "succeeded", `${job.type}: ${done.error} / ${done.reason}`);
  }
  const revisions = core.listArtifactsOfKind(id, "scene_revision");
  assert.equal(revisions.length, 1);
  assert.equal(revisions[0]!.meta.source, source);
});

const UNSUPPORTED: [string, Uint8Array][] = [
  ["house.pln", new Uint8Array([0x50, 0x4c, 0x4e, 1, 2, 3])],
  ["house.dae", new TextEncoder().encode('<?xml version="1.0"?><COLLADA version="1.4.1"></COLLADA>')],
  ["house.ifc", new TextEncoder().encode("ISO-10303-21;\nHEADER;")],
  ["House.PLA", new Uint8Array([1, 2, 3])],
  ["house.rvt", new Uint8Array([1, 2, 3])],
  ["house.3dm", new Uint8Array([1, 2, 3])],
];

test("uploading a model file of a format no registered reader handles (.pln, .dae, .ifc …) is refused with the format-unsupported reason from adapterFor; no job starts and nothing is stored", async () => {
  const { id } = core.createProject({ title: "Archicad" });
  for (const [name, bytes] of UNSUPPORTED) {
    const expected = scene.adapterFor(name, bytes);
    assert.ok(scene.isRefusal(expected) && expected.code === "format-unsupported", `${name}: adapterFor refuses it as format-unsupported`);
    const { status, body } = await upload(id, name, bytes);
    assert.ok(status >= 400 && status < 500, `${name}: refused, not ${status}`);
    assert.equal(body.error, expected.message, `${name}: the reason from adapterFor`);
  }
  const archicad = scene.adapterFor("house.pln", new Uint8Array());
  assert.match(scene.isRefusal(archicad) ? archicad.message : "", /File › Save As › FBX/, "for Archicad: how to export a supported file");
  assert.deepEqual(core.listInputs(id), [], "nothing is stored");
  assert.deepEqual(core.listJobs(id), [], "no job starts");
  assert.deepEqual(core.listArtifacts(id), []);
});

test("regression guard: images and other files that are no model files are still added", async () => {
  const { id } = core.createProject({ title: "Views" });
  for (const [name, bytes] of [["street.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], ["notes.txt", new TextEncoder().encode("x")], ["plan.pdf", new TextEncoder().encode("%PDF-1.7")]] as const) {
    assert.equal((await upload(id, name, bytes)).status, 201, name);
  }
  assert.equal(core.listInputs(id).length, 3);
  assert.deepEqual(core.listJobs(id), []);
});

test("regression guard: a project that already has a scene_import record from Blender still lists it in the Model card", async () => {
  const { id } = core.createProject({ title: "Imported before" });
  const input = core.saveInput(id, { filename: "house.skp", mime: "", bytes: oneBox() });
  core.ensureProjectDirs(id);
  const relPath = "scene/import-before.json";
  const cameras = ["Scene 1", "Garden side"].map((name) => ({ name, object: name, projection: "perspective", fovDeg: 35, hiddenTags: [] }));
  writeFileSync(core.resolveInProject(id, relPath), JSON.stringify({ source: input.relPath, counts: { objects: 1, materials: 1, cameras: 2 }, cameras, skipped: [], site: { ground: true, neighbours: false } }));
  core.addArtifact({ projectId: id, kind: "scene_import", relPath, label: "house.skp", meta: { source: input.relPath } });
  const response = await modelFilesRoute.GET(new Request("http://localhost:3100/api/x"), ctx(id));
  assert.equal(response.status, 200);
  const { files } = (await response.json()) as { files: { source: string; geometry: { status: string; scenes?: string[]; site?: unknown } }[] };
  assert.equal(files.length, 1);
  assert.deepEqual(files[0]!.geometry, { status: "read", scenes: ["Scene 1", "Garden side"], site: { ground: true, neighbours: false } });
});

// Last in the file: a reader that is registered stays so for the process.
test("an added .fbx is refused while no reader for it is registered, and nothing is stored; with a reader registered it is added and its import starts", async () => {
  const { id } = core.createProject({ title: "FBX" });
  const bytes = fbxFile({ do: "cube", tag: "upload" });
  const refusal = scene.adapterFor("house.fbx", bytes);
  assert.ok(scene.isRefusal(refusal) && refusal.code === "format-unsupported", "no reader for .fbx is registered");
  const refused = await upload(id, "house.fbx", bytes);
  assert.ok(refused.status >= 400 && refused.status < 500, `refused, not ${refused.status}`);
  assert.equal(refused.body.error, refusal.message);
  assert.deepEqual([core.listInputs(id), core.listJobs(id), core.listArtifacts(id)], [[], [], []]);

  scene.registerSceneAdapter(mockAdapter({ kind: "archicad", sceneRevision: scene.sceneRevision }));
  const added = await upload(id, "house.fbx", bytes);
  assert.equal(added.status, 201);
  const [job, ...more] = core.listJobs(id);
  assert.deepEqual([job?.type, job?.payload, more.length], ["scene.import", { source: added.body.inputs?.[0]?.relPath, label: "house.fbx" }, 0]);
  assert.equal((await core.waitForJob(job!.id)).status, "succeeded");
});
