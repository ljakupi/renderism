// Issue #152: small SketchUp files, written while the test runs (support/skp-writer.ts), read into the scene
// contract by the job scene.import. The contract is at the top of skp-scene.test.ts. Here:
//
// - a saved scene that hides one placement lists that placement's occurrence id in its view's
//   hiddenOccurrences; a hidden id that names no placement gives that view the hold hidden-objects-unresolved;
// - a page's hidden tags are its view's hiddenLayers; a tag switched off in the file is a hidden layer;
// - a face painted differently on each side is one source face with two sets of triangles: side 0 as wound,
//   with the front material, side 1 reversed, with the back material;
// - materials are joined with extractSkp's by name: pbr carries the file's physically based values.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { parseSkp } from "openskp";
import { materialXml } from "./support/skp-files.ts";
import { type Folder, meshData, readFolder, temporaryData } from "./support/skp-scene.ts";
import { box, changeScene, KEEPS, m, newModel, rewrite } from "./support/skp-writer.ts";

const { remove } = temporaryData("skp-scene-files");
const core = await import("@renderism/core");
after(() => {
  core.closeDb();
  remove();
});

let loaded: Promise<typeof import("../../scene/src/index.ts")> | undefined;
const load = () => (loaded ??= (async () => {
  const skp = await import("../src/index.ts");
  const scene = await import("../../scene/src/index.ts");
  skp.registerSkpJobs();
  scene.registerSceneJobs();
  return scene;
})());

/** Add the file to a new project, import it with scene.import, and read the published folder back. */
async function imported(bytes: Uint8Array): Promise<Folder> {
  const scene = await load();
  const { id } = core.createProject({ title: "Small file" });
  const input = core.saveInput(id, { filename: "model.skp", mime: "", bytes });
  const job = scene.startSceneImport(input);
  assert.ok(job, "adding the .skp starts scene.import: a reader for .skp is registered");
  const done = await core.waitForJob(job.id);
  assert.equal(done.status, "succeeded", `${done.error} / ${done.reason}`);
  const revision = String(core.listArtifactsOfKind(id, "scene_revision")[0]?.meta.sceneRevision);
  return readFolder(core.resolveInProject(id, `scenes/${revision}`));
}

/** Two groups side by side and a saved scene "Street"; `hides` are the entity ids the scene hides. */
function twoGroups(hides: number[]): Uint8Array {
  const model = newModel();
  model.addGroup("Kept", (group) => box(group, [1, 1, 1]));
  model.addGroup("Hidden in the view", (group) => box(group, [1, 1, 1]), { translation: m(3, 0, 0) });
  model.addScene("Street", m(2, -8, 1.6), m(2, 0, 0.5), { fov: 40 });
  if (hides.length) changeScene(model, "Street", { keeps: KEEPS.camera | KEEPS.hiddenObjects, hides });
  return model.toBytes();
}
/** The entity id SketchUp gives the second group: the file is written the same way each time. */
const hiddenGroupId = () => {
  const found = parseSkp(twoGroups([])).root.instances.find((instance) => instance.name === "Hidden in the view")?.id;
  assert.equal(typeof found, "number");
  return found as number;
};

test("a test file whose page hides one placement publishes that placement's id in the view's hiddenOccurrences", async () => {
  const { json, findings } = await imported(twoGroups([hiddenGroupId()]));
  const [view, ...more] = json.views;
  assert.ok(view && more.length === 0, "one view");
  const hidden = json.occurrences.filter((occurrence) => occurrence.name === "Hidden in the view");
  assert.equal(hidden.length, 1);
  assert.deepEqual(view.hiddenOccurrences, [hidden[0]!.id]);
  assert.equal(hidden[0]!.hidden, false, "hidden in the view only, not in the model");
  assert.deepEqual(findings.filter((finding) => finding.code === "hidden-objects-unresolved"), []);
});

test("a hidden id of a page that names no placement gives that view the hold hidden-objects-unresolved", async () => {
  const { json, findings } = await imported(twoGroups([999_999]));
  const [view] = json.views;
  assert.ok(view);
  assert.deepEqual(view.hiddenOccurrences, []);
  const unresolved = findings.filter((finding) => finding.code === "hidden-objects-unresolved");
  assert.ok(unresolved.length >= 1, "the hold is there");
  for (const finding of unresolved) {
    assert.equal(finding.severity, "hold");
    assert.ok(finding.views === "all" || finding.views.includes(view.id), "it concerns the view");
  }
});

test("the page's hidden tags are the view's hiddenLayers, and a tag switched off in the file is a hidden layer", async () => {
  const model = newModel();
  const survey = model.addLayer("Old survey", { hidden: true });
  const garden = model.addLayer("Garden");
  model.addGroup("Survey", (group) => box(group, [1, 1, 1]), { layer: survey });
  model.addGroup("Bench", (group) => box(group, [1, 1, 1]), { layer: garden, translation: m(3, 0, 0) });
  model.addScene("Plan", m(2, 0.5, 20), m(2, 0.5, 0), { up: [0, 1, 0], perspective: false, orthoHeight: 10 / 0.0254, hiddenLayers: [garden] });
  const { json } = await imported(model.toBytes());
  const layers = Object.fromEntries(json.layers.map(({ name, hidden }) => [name, hidden]));
  assert.equal(layers["Old survey"], true);
  assert.equal(layers.Garden, false);
  assert.deepEqual(json.views.find((view) => view.name === "Plan")?.hiddenLayers, ["Garden"]);
  const occurrence = (name: string) => json.occurrences.find((candidate) => candidate.name === name);
  assert.deepEqual([occurrence("Survey")?.layer, occurrence("Bench")?.layer], ["Old survey", "Garden"]);
});

test("a face painted differently on each side: one sourceFace, side 0 as wound with the front material, side 1 reversed with the back material", async () => {
  const model = newModel();
  const oak = model.addMaterial("Oak", [150, 111, 51]);
  const red = model.addMaterial("Red", [200, 20, 20]);
  model.addGroup("Box", (group) => box(group, [1, 1, 1], { material: oak, backMaterial: red }));
  const { json, bin } = await imported(model.toBytes());
  const index = (name: string) => json.materials.findIndex((material) => material.name === name);
  const [oakIndex, redIndex] = [index("Oak"), index("Red")];
  assert.ok(oakIndex >= 0 && redIndex >= 0 && oakIndex !== redIndex, "both materials are in the scene");
  const occurrence = json.occurrences.find((candidate) => candidate.name === "Box");
  const mesh = json.meshes[occurrence?.mesh ?? -1];
  assert.ok(mesh, "the box has a mesh");
  const data = meshData(bin, mesh);
  assert.equal(mesh.triangles, 24, "six faces, two triangles each, on each side");
  const faces = new Map<number, { 0: number[]; 1: number[] }>();
  for (let t = 0; t < mesh.triangles; t++) {
    const face = faces.get(data.sourceFace[t]!) ?? { 0: [], 1: [] };
    faces.set(data.sourceFace[t]!, face);
    face[data.side[t] as 0 | 1].push(t);
  }
  assert.equal(faces.size, 6, "one sourceFace per face of the box");
  for (const [sourceFace, sides] of faces) {
    assert.equal(sides[0].length, 2, `source face ${sourceFace}, side 0`);
    assert.equal(sides[1].length, 2, `source face ${sourceFace}, side 1`);
    assert.deepEqual(sides[0].map((t) => data.material[t]), [oakIndex, oakIndex]);
    assert.deepEqual(sides[1].map((t) => data.material[t]), [redIndex, redIndex]);
  }
  // Side 0 of the bottom face (z = 0) faces down, out of the box: SketchUp's front of a box's faces is outside.
  const corner = (vertex: number) => [0, 1, 2].map((i) => data.positions[vertex * 3 + i]!);
  const normalZ = (t: number) => {
    const [p, q, r] = [0, 1, 2].map((k) => corner(data.indices[t * 3 + k]!));
    return (q![0]! - p![0]!) * (r![1]! - p![1]!) - (q![1]! - p![1]!) * (r![0]! - p![0]!);
  };
  const bottom = [...faces.values()].find((sides) => sides[0].every((t) => [0, 1, 2].every((k) => Math.abs(corner(data.indices[t * 3 + k]!)[2]!) < 1e-6)));
  assert.ok(bottom, "the bottom face");
  for (const t of bottom[0]) assert.ok(normalZ(t) < 0, "side 0 of the bottom faces down");
  for (const t of bottom[1]) assert.ok(normalZ(t) > 0, "side 1 of the bottom faces up, into the box");
});

test("materials are joined with the file's material.xml by name: pbr carries its physically based values, and a material without them has none", async () => {
  const model = newModel();
  const oak = model.addMaterial("Oak", [150, 111, 51]);
  const red = model.addMaterial("Red", [200, 20, 20]);
  model.addGroup("Box", (group) => box(group, [1, 1, 1], { material: oak, backMaterial: red }));
  const bytes = await rewrite(model.toBytes(), (entry) => (entry.name === "materials/Oak/material.xml"
    ? { ...entry, data: materialXml({ name: "Oak", rgb: [150, 111, 51], pbr: { roughness: 0.4, metalness: 0.1 } }) }
    : entry));
  const { json, findings } = await imported(bytes);
  const material = (name: string) => json.materials.find((candidate) => candidate.name === name);
  assert.deepEqual(material("Oak")?.pbr, { roughness: 0.4, metallic: 0.1 });
  assert.equal(material("Red")?.pbr, null);
  assert.deepEqual(material("Red")?.color, [200, 20, 20]);
  assert.deepEqual(findings.filter((finding) => finding.code === "material-unmatched"), []);
});
