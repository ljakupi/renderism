// Issue #152 (M3 · SketchUp files into the scene contract): the Modern House fixture, read by the SketchUp
// reader of the model route into one scene revision. The contract these tests expect:
//
//   registerSkpJobs()   (@renderism/skp) also registers the SceneAdapter of M1 for SketchUp files:
//                       id "sketchup-openskp", version "1", extensions [".skp"], formats ["skp"].
//                       The job scene.import (startSceneImport of @renderism/scene) then reads a .skp into
//                       scenes/<revision>/ (scene.json, scene.bin, textures/, import.json).
//   scene.json          as packages/scene/src/schema.ts, with:
//                       - one material per material of the file (27 for the fixture), joined with what
//                         extractSkp reads by name: texture.repeatM = [widthM, heightM], texture.tint for a
//                         colorized texture (null otherwise), pbr from the file's physically based values.
//                         A face without paint has NO_MATERIAL, not a material of its own.
//                       - occurrences named as in the file (a generated name is the definition's), each with
//                         its own sourcePath; one more at most per tag for the faces drawn outside any group.
//                       - per triangle: side (0 front, 1 back) and sourceFace (the source face it came from).
//                       - views from the saved scenes: camera position, target, up in metres, fovDeg, fovAxis,
//                         aspect null, with the warn finding "aspect-from-window".
//                       - units.sourceUnit "inch"; source.product "sketchup", format "skp".
//   import.json         as importRecordSchema, plus
//                       - `site`: the site check of #31, { ground, neighbours, provenance: "derived" };
//                       - `settingsFromFile` (only with skppy): { provenance: "source", latitude, longitude,
//                         time (as skppy gives it: seconds), geoReferenced, ... }, fields named as skppy names them.
//   skppy               runs with the Python of RENDERISM_SKPPY_PYTHON, by default
//                       workers/skp-metadata/.venv/bin/python (installed with `uv sync --frozen` there).
//                       With it, a location that is not georeferenced gives the info finding "location-not-used".
//
// Findings are looked for in scene.json and import.json together. The fixture is imported once, through
// the job, and the published folder is read back.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { after, test } from "node:test";
import { buildInstancedScene } from "openskp";
import sharp from "sharp";
import { FIXTURE } from "./support/skp-files.ts";
import { allNear, apply, type Folder, meshData, near, PATIENT, readFolder, temporaryData, WITH_SKPPY, worldBox, worldMatrices } from "./support/skp-scene.ts";

const { dir, remove } = temporaryData("skp-scene");
const core = await import("@renderism/core");
after(() => {
  core.closeDb();
  remove();
});

const REPO = resolve(import.meta.dirname, "../../..");

type Modules = { skp: typeof import("../src/index.ts"); scene: typeof import("../../scene/src/index.ts") };
let loaded: Promise<Modules> | undefined;
/** The packages, with the SketchUp reader and the job registered as the app does. */
const load = () => (loaded ??= (async () => {
  const skp = await import("../src/index.ts");
  const scene = await import("../../scene/src/index.ts");
  skp.registerSkpJobs();
  scene.registerSceneJobs();
  return { skp, scene };
})());

type Imported = Folder & { projectId: string; revisions: number };
let imported: Promise<Imported> | undefined;
/** The fixture, imported once through the job scene.import. */
const house = () => (imported ??= importHouse());
async function importHouse(): Promise<Imported> {
  const { scene } = await load();
  const { id } = core.createProject({ title: "Modern house" });
  const input = core.saveInput(id, { filename: "modern-house-furnished.skp", mime: "", bytes: readFileSync(FIXTURE) });
  const job = scene.startSceneImport(input);
  assert.ok(job, "adding the .skp starts scene.import: a reader for .skp is registered");
  const done = await core.waitForJob(job.id);
  assert.equal(done.status, "succeeded", `${done.error} / ${done.reason}`);
  const artifacts = core.listArtifactsOfKind(id, "scene_revision");
  const revision = String(artifacts[0]?.meta.sceneRevision);
  assert.ok(await scene.publishedScene(id, revision), "the revision is published and passes readScene");
  return { projectId: id, revisions: artifacts.length, ...readFolder(core.resolveInProject(id, `scenes/${revision}`)) };
}

let materials: Promise<Awaited<ReturnType<Modules["skp"]["extractSkp"]>>["materials"]> | undefined;
/** What extractSkp (#30) reads of the fixture's materials: the measure for the joined ones. */
const fileMaterials = () => (materials ??= load().then(({ skp }) => skp.extractSkp(FIXTURE, join(dir, "materials"))).then((contents) => contents.materials));

const byName = (folder: Folder, name: string) => {
  const found = folder.json.materials.filter((material) => material.name === name);
  assert.equal(found.length, 1, `one material named ${name}`);
  return found[0]!;
};
const findingsWith = (folder: Folder, code: string) => folder.findings.filter((finding) => finding.code === code);
const concerns = (finding: { views: string[] | "all" }, viewId: string) => finding.views === "all" || finding.views.includes(viewId);

// ---------------------------------------------------------------------------------------------
// The reader

test("the SketchUp reader is registered with M1's registry as sketchup-openskp, version 1, for .skp files", PATIENT, async () => {
  const { scene } = await load();
  const adapter = scene.adapterFor("modern-house-furnished.skp", readFileSync(FIXTURE).subarray(0, scene.SNIFF_BYTES));
  assert.ok(!scene.isRefusal(adapter), `no reader for .skp: ${scene.isRefusal(adapter) ? adapter.detail : ""}`);
  assert.deepEqual([adapter.id, adapter.version, adapter.extensions, adapter.formats], ["sketchup-openskp", "1", [".skp"], ["skp"]]);
});

// ---------------------------------------------------------------------------------------------
// Modern House publishes one scene revision with ...

test("Modern House publishes one scene revision, written by sketchup-openskp from a SketchUp file in inches", PATIENT, async () => {
  const folder = await house();
  assert.equal(folder.revisions, 1);
  assert.deepEqual(readdirSync(core.resolveInProject(folder.projectId, "scenes")), [folder.record.sceneRevision]);
  assert.deepEqual([folder.record.adapter.id, folder.record.adapter.version], ["sketchup-openskp", "1"]);
  assert.deepEqual([folder.json.source.product, folder.json.source.format, folder.json.units.sourceUnit], ["sketchup", "skp", "inch"]);
});

test("Modern House: 1439 placements among its occurrences, each with its own sourcePath", PATIENT, async () => {
  const { json, record } = await house();
  // Beside the 1439 placements there is at most one occurrence per tag for the faces drawn outside any group.
  const others = json.occurrences.length - 1439;
  assert.ok(others >= 0 && others <= json.layers.length, `${json.occurrences.length} occurrences for 1439 placements and ${json.layers.length} tags`);
  assert.equal(new Set(json.occurrences.map((occurrence) => occurrence.sourcePath)).size, json.occurrences.length, "two placements of one component differ");
  assert.equal(json.occurrences.filter((occurrence) => occurrence.name === "interior door").length, 14);
  assert.equal(record.counts.occurrences, json.occurrences.length);
});

test("Modern House: 27 materials, the file's own, 16 of them with a texture", PATIENT, async () => {
  const folder = await house();
  const expected = (await fileMaterials()).map((material) => material.name).sort();
  assert.equal(expected.length, 27);
  assert.deepEqual(folder.json.materials.map((material) => material.name).sort(), expected);
  assert.equal(folder.json.materials.filter((material) => material.texture).length, 16);
  assert.deepEqual([folder.record.counts.materials, folder.record.counts.texturedMaterials], [27, 16]);
  assert.deepEqual(findingsWith(folder, "material-unmatched"), [], "every material is joined by its name");
});

test("Modern House: layers Layer0, 1st floor, 2nd floor and roof, all visible", PATIENT, async () => {
  const { json } = await house();
  const layers = [...json.layers].sort((a, b) => a.name.localeCompare(b.name));
  assert.deepEqual(layers, [
    { name: "1st floor", hidden: false }, { name: "2nd floor", hidden: false }, { name: "Layer0", hidden: false }, { name: "roof", hidden: false },
  ]);
});

test("Modern House: one saved view, \"Scene 1\"", PATIENT, async () => {
  const { json, record } = await house();
  assert.deepEqual(json.views.map((view) => view.name), ["Scene 1"]);
  assert.equal(record.counts.views, 1);
});

test("Modern House: bounds of 13.416 × 20.444 × 7.047 m within 1 mm, in the geometry and in import.json", PATIENT, async () => {
  const folder = await house();
  const [min, max] = worldBox(folder);
  allNear(max.map((value, axis) => value - min[axis]!), [13.416, 20.444, 7.047], 0.001, "size of the placed geometry");
  allNear(min, [0, 0, 0], 0.001, "the model's own origin");
  const [low, high] = folder.record.boundsM;
  allNear(high!.map((value, axis) => value - low![axis]!), [13.416, 20.444, 7.047], 0.001, "boundsM");
});

// ---------------------------------------------------------------------------------------------
// Two extracts are the same bytes

test("two extracts of the fixture into different temporary folders give byte-identical scene.json, scene.bin and textures; only import.json timings differ", PATIENT, async () => {
  const { scene } = await load();
  const adapter = scene.adapterFor("modern-house-furnished.skp", readFileSync(FIXTURE).subarray(0, scene.SNIFF_BYTES));
  assert.ok(!scene.isRefusal(adapter), "a reader for .skp is registered");
  const extract = async () => {
    const folder = mkdtempSync(join(dir, "extract-"));
    await adapter.extract(FIXTURE, folder, { signal: new AbortController().signal, progress: () => {} });
    return folder;
  };
  const [a, b] = [await extract(), await extract()];
  for (const name of ["scene.json", "scene.bin"]) assert.ok(readFileSync(join(a, name)).equals(readFileSync(join(b, name))), `${name} differs`);
  const textures = (folder: string) => readdirSync(join(folder, "textures")).sort().map((name) => [name, readFileSync(join(folder, "textures", name)).toString("base64")]);
  assert.deepEqual(textures(a), textures(b));
  const record = (folder: string) => {
    const { timings: _timings, peakMemoryMb: _memory, ...rest } = JSON.parse(readFileSync(join(folder, "import.json"), "utf8")) as Record<string, unknown>;
    return rest;
  };
  assert.deepEqual(record(a), record(b));
});

// ---------------------------------------------------------------------------------------------
// Two sides of a face

test("for every source face of the fixture with side-1 triangles, they share the face's sourceFace with its side-0 triangles, facing the other way; faces painted differently on each side carry different materials", PATIENT, async () => {
  const { json, bin } = await house();
  let backs = 0;
  let paintedDifferently = 0;
  for (const mesh of json.meshes) {
    const data = meshData(bin, mesh);
    const corner = (vertex: number) => [data.positions[vertex * 3]!, data.positions[vertex * 3 + 1]!, data.positions[vertex * 3 + 2]!];
    const cornersOf = (t: number) => [data.indices[t * 3]!, data.indices[t * 3 + 1]!, data.indices[t * 3 + 2]!].map(corner);
    const key = (point: number[]) => point.map((value) => Math.round(value * 1e4)).join(",");
    const normal = (t: number) => {
      const [p, q, r] = cornersOf(t);
      const u = q!.map((value, i) => value - p![i]!), v = r!.map((value, i) => value - p![i]!);
      return [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
    };
    type Face = { corners: Set<string>; normal: number[]; materials: [Set<number>, Set<number>]; backs: number[] };
    const faces = new Map<number, Face>();
    for (let t = 0; t < mesh.triangles; t++) {
      const side = data.side[t]!;
      assert.ok(side === 0 || side === 1, `${mesh.name}: side ${side}`);
      const face = faces.get(data.sourceFace[t]!) ?? { corners: new Set(), normal: [0, 0, 0], materials: [new Set(), new Set()], backs: [] };
      faces.set(data.sourceFace[t]!, face);
      face.materials[side]!.add(data.material[t]!);
      if (side === 1) face.backs.push(t);
      else {
        for (const point of cornersOf(t)) face.corners.add(key(point));
        face.normal = face.normal.map((value, i) => value + normal(t)[i]!);
      }
    }
    for (const [sourceFace, face] of faces) {
      if (!face.backs.length) continue;
      backs += face.backs.length;
      assert.ok(face.corners.size > 0, `${mesh.name}: source face ${sourceFace} has side-1 triangles and no side-0 ones`);
      for (const t of face.backs) {
        for (const point of cornersOf(t)) assert.ok(face.corners.has(key(point)), `${mesh.name}: a side-1 triangle of source face ${sourceFace} has a corner its side 0 has not`);
        const n = normal(t);
        assert.ok(n.reduce((sum, value, i) => sum + value * face.normal[i]!, 0) < 0, `${mesh.name}: a side-1 triangle of source face ${sourceFace} faces the same way as side 0`);
      }
      for (const side of [0, 1] as const) assert.equal(face.materials[side].size, 1, `${mesh.name}: source face ${sourceFace} has one material on side ${side}`);
      const [front] = face.materials[0];
      const [back] = face.materials[1];
      if (front !== back) paintedDifferently++;
    }
  }
  assert.ok(backs > 0, "the fixture has back sides");
  // OpenSKP finds 1312 faces painted differently on each side in the fixture's definitions.
  assert.ok(paintedDifferently > 0, "faces painted differently on each side carry different material indices");
});

// ---------------------------------------------------------------------------------------------
// Known sizes

test("the inner doors measure 1.000 m × 2.25 m within 1 mm, as in #32's test", PATIENT, async () => {
  const folder = await house();
  const doors = folder.json.occurrences.flatMap((occurrence, i) => (occurrence.name === "interior door" ? [i] : []));
  assert.equal(doors.length, 14);
  for (const door of doors) {
    const [min, max] = worldBox(folder, door);
    const [, width, height] = max.map((value, axis) => value - min[axis]!).sort((a, b) => a - b);
    near(width!, 1, 0.001, "a door's width");
    near(height!, 2.25, 0.001, "a door's height");
  }
});

test("one repeat of the siding is 0.973 m ± 0.002 m in texture.repeatM, and every textured material has extractSkp's size of one repeat", PATIENT, async () => {
  const folder = await house();
  const siding = byName(folder, "Modern Siding").texture;
  assert.ok(siding?.repeatM, "the siding has the size of one repeat");
  allNear(siding.repeatM, [0.973, 0.973], 0.002, "one repeat of the siding");
  for (const { name, texture } of await fileMaterials()) {
    const joined = byName(folder, name);
    if (!texture) {
      assert.equal(joined.texture, null, name);
      continue;
    }
    assert.ok(joined.texture?.repeatM, `${name} has repeatM`);
    allNear(joined.texture.repeatM, [texture.widthM, texture.heightM], 1e-6, `one repeat of ${name}`);
    assert.ok(existsSync(join(folder.folder, joined.texture.file)), `${name}: its texture is in the scene folder`);
  }
});

// ---------------------------------------------------------------------------------------------
// Tinted once

// Pixels of the fixture's two colorized textures (OpenSKP's colorize of the image in the file, as SketchUp
// shows it; measured with the reader of #32): where, the image in the file, and the image tinted once.
const TINTED = {
  "*27": [[0, 0, [204, 204, 204], [177, 173, 169]], [100, 37, [218, 218, 218], [190, 187, 184]], [200, 150, [198, 198, 198], [171, 167, 163]]],
  "*1": [[0, 0, [57, 53, 54], [40, 41, 37]], [300, 77, [91, 87, 88], [75, 76, 70]], [450, 400, [24, 20, 21], [6, 7, 5]]],
} as const;

test("a colorized texture is tinted exactly once: the written texture has the source pixels tinted once, not as in the file and not tinted twice", PATIENT, async () => {
  const folder = await house();
  for (const [name, pixels] of Object.entries(TINTED)) {
    const { texture } = byName(folder, name);
    assert.ok(texture, `${name} has a texture`);
    assert.ok(texture.tint, `${name} is colorized: texture.tint is set`);
    const { data, info } = await sharp(join(folder.folder, texture.file)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    for (const [x, y, source, once] of pixels) {
      const at = (y * info.width + x) * info.channels;
      const written = [data[at]!, data[at + 1]!, data[at + 2]!];
      allNear(written, once, 2, `${name} at ${x}, ${y}: tinted once`);
      assert.ok(written.some((value, i) => Math.abs(value - source[i]!) > 2), `${name} at ${x}, ${y} is as in the file: not tinted`);
    }
  }
  assert.equal(byName(folder, "Modern Siding").texture?.tint, null, "a texture that is not colorized has no tint");
});

// ---------------------------------------------------------------------------------------------
// The saved view

test("\"Scene 1\" has position (25.204, −8.796, 4.295) m within 1 mm, fovDeg 35, fovAxis vertical, aspect null, and the finding aspect-from-window", PATIENT, async () => {
  const folder = await house();
  const [view] = folder.json.views;
  assert.ok(view);
  const { camera } = view;
  assert.equal(camera.projection, "perspective");
  allNear(camera.position, [25.204, -8.796, 4.295], 0.001, "position");
  near(camera.fovDeg ?? NaN, 35, 1e-6, "fovDeg");
  assert.equal(camera.fovAxis, "vertical");
  assert.equal(camera.aspect, null);
  // docs/skp-reader.md, in inches: eye (992.3, -346.3, 169.1), target (269.7, 292.5, 112.4), up (-0.044, 0.039, 0.998).
  const away = [269.7 - 992.3, 292.5 + 346.3, 112.4 - 169.1];
  const towards = camera.target.map((value, i) => value - camera.position[i]!);
  allNear(towards.map((value) => value / Math.hypot(...towards)), away.map((value) => value / Math.hypot(...away)), 0.002, "direction");
  allNear(camera.up.map((value) => value / Math.hypot(...camera.up)), [-0.044, 0.039, 0.998], 0.002, "up");
  const aspect = findingsWith(folder, "aspect-from-window").filter((finding) => concerns(finding, view.id));
  assert.ok(aspect.length >= 1, "the finding aspect-from-window concerns Scene 1");
  assert.ok(aspect.every((finding) => finding.severity === "warn"), "aspect-from-window is a warning");
  assert.deepEqual([view.hiddenLayers, view.hiddenOccurrences], [[], []]);
});

// ---------------------------------------------------------------------------------------------
// Sun and site, through skppy

test("with the skppy environment installed, the fixture's location and shadow time are in import.json with geoReferenced: false, scene.site is null, and an info finding says the location was not used",
  WITH_SKPPY,
  async () => {
    const folder = await house();
    const settings = folder.record.settingsFromFile as Record<string, unknown> | undefined;
    assert.ok(settings, "import.json has settingsFromFile");
    assert.equal(settings.provenance, "source");
    near(Number(settings.latitude), 40.018309, 1e-5, "latitude");
    near(Number(settings.longitude), -105.242139, 1e-5, "longitude");
    // 8 November 2016, 13:30, as SketchUp stores it.
    assert.equal(settings.time, 1478611800);
    assert.equal(settings.geoReferenced, false);
    assert.equal(folder.json.site, null, "the default location never becomes the site");
    assert.equal(folder.json.sun, null);
    const notUsed = findingsWith(folder, "location-not-used");
    assert.equal(notUsed.length >= 1 && notUsed.every((finding) => finding.severity === "info"), true, "an info finding location-not-used");
    // skppy reads fov_is_height = true for the fixture: the axis comes from the file.
    assert.equal(folder.json.views[0]?.camera.fovAxis, "vertical");
    assert.deepEqual(findingsWith(folder, "fov-axis-assumed"), []);
  });

test("the skppy environment is pinned: workers/skp-metadata has pyproject.toml and a committed uv.lock with skppy 0.10.0", () => {
  const folder = join(REPO, "workers/skp-metadata");
  assert.ok(existsSync(join(folder, "pyproject.toml")), "pyproject.toml");
  const lock = existsSync(join(folder, "uv.lock")) ? readFileSync(join(folder, "uv.lock"), "utf8") : "";
  assert.match(lock, /name = "skppy"\s*\nversion = "0\.10\.0"/, "uv.lock pins skppy 0.10.0");
});

test("import.json keeps the site check of #31 as `site`, with provenance derived", PATIENT, async () => {
  const { record } = await house();
  assert.deepEqual(record.site, { ground: false, neighbours: false, provenance: "derived" });
});

// ---------------------------------------------------------------------------------------------
// The hidden face

// The fixture's one hidden face: a 13-sided face in the plane x = 0 of "Group#604", placed once, in that
// group's own coordinates in metres (OpenSKP's reading of the file).
const HIDDEN_FACE = [
  [0, 0.35, 0.1633], [0, 0.38, 0.1633], [0, 0.3788, 0.1665], [0, 0.3769, 0.1693], [0, 0.3745, 0.1717], [0, 0.3716, 0.1735], [0, 0.3684, 0.1746],
  [0, 0.365, 0.1749], [0, 0.3616, 0.1746], [0, 0.3584, 0.1735], [0, 0.3555, 0.1717], [0, 0.3531, 0.1693], [0, 0.3512, 0.1665],
];

test("the fixture's one hidden face is in no mesh and is counted in skipped", PATIENT, async () => {
  const folder = await house();
  const groups = folder.json.occurrences.filter((occurrence) => occurrence.name === "Group#604");
  assert.equal(groups.length, 1, "the group with the hidden face is placed once");
  const mesh = folder.json.meshes[groups[0]!.mesh ?? -1];
  assert.ok(mesh, "the group has faces that are not hidden");
  const data = meshData(folder.bin, mesh);
  const onFace = (vertex: number) => HIDDEN_FACE.some((point) => Math.hypot(...point.map((value, i) => value - data.positions[vertex * 3 + i]!)) < 2e-4);
  let touching = 0;
  let inside = 0;
  for (let t = 0; t < mesh.triangles; t++) {
    const on = [0, 1, 2].filter((k) => onFace(data.indices[t * 3 + k]!)).length;
    if (on > 0) touching++;
    if (on === 3) inside++;
  }
  assert.ok(touching > 0, "the faces around the hidden one are there, where they belong");
  assert.equal(inside, 0, "no triangle of the hidden face");
  const hidden = folder.record.skipped.filter(({ what, why }) => /hidden/i.test(`${what} ${why}`) && /face/i.test(`${what} ${why}`));
  assert.deepEqual(hidden.map(({ count }) => count), [1], JSON.stringify(folder.record.skipped));
});

// ---------------------------------------------------------------------------------------------
// Smoothing, either way it is read

test("smoothing is read with a unit normal per vertex in every mesh, or not read: no normals, unsupported-by-reader and the info finding smoothing-not-read", PATIENT, async () => {
  const folder = await house();
  const { smoothing } = folder.json.capabilities;
  if (smoothing === "read") {
    for (const mesh of folder.json.meshes) {
      const { normals } = meshData(folder.bin, mesh);
      assert.ok(normals, `${mesh.name} has normals`);
      for (let v = 0; v < normals.length; v += 3) near(Math.hypot(normals[v]!, normals[v + 1]!, normals[v + 2]!), 1, 1e-3, `${mesh.name}: a normal's length`);
    }
    assert.deepEqual(findingsWith(folder, "smoothing-not-read"), []);
  } else {
    assert.equal(smoothing, "unsupported-by-reader");
    assert.ok(folder.json.meshes.every((mesh) => mesh.buffers.normals === undefined), "no normals");
    assert.ok(findingsWith(folder, "smoothing-not-read").some((finding) => finding.severity === "info"));
  }
});

// ---------------------------------------------------------------------------------------------
// Triangles without a surface, and which way up a texture is

test("triangles without a surface are left out and counted in skipped: what OpenSKP gives for the fixture is in the meshes or in that count", PATIENT, async () => {
  const { json, bin, record } = await house();
  for (const mesh of json.meshes) {
    const { positions, indices } = meshData(bin, mesh);
    for (let t = 0; t < mesh.triangles; t++) {
      const [p, q, r] = [0, 1, 2].map((k) => [0, 1, 2].map((axis) => positions[indices[t * 3 + k]! * 3 + axis]!));
      const u = q!.map((value, i) => value - p![i]!), v = r!.map((value, i) => value - p![i]!);
      const area = Math.hypot(u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!);
      if (!(area > 0)) assert.fail(`${mesh.name}: triangle ${t} has no surface`);
    }
  }
  // A set with a material for both sides stands for a triangle on each.
  const read = buildInstancedScene(readFileSync(FIXTURE), {});
  const sides = (read.gltfMaterials as { doubleSided?: boolean }[]).map(({ doubleSided }) => (doubleSided ? 2 : 1));
  const given = read.meshResources.flatMap(({ primitives }) => primitives).reduce((sum, { indices, materialIndex }) => sum + (indices.length / 3) * sides[materialIndex]!, 0);
  const left = record.skipped.filter(({ what }) => /triangle/i.test(what));
  assert.equal(left.length, 1, JSON.stringify(record.skipped));
  assert.equal(json.meshes.reduce((sum, { triangles }) => sum + triangles, 0) + left[0]!.count, given);
});

// In the image file the panel's writing is upright. One repeat of it is 0.1214 m high, and the panel stands upright.
test("v = 0 is at the bottom of the texture image: on the fixture's oven panel v grows with the height, one repeat for the height of one image", PATIENT, async () => {
  const folder = await house();
  const { json, bin } = folder;
  const material = json.materials.indexOf(byName(folder, "<Burnt Umber>1"));
  const repeatM = json.materials[material]!.texture!.repeatM![1];
  const world = worldMatrices(json.occurrences);
  const points: { height: number; v: number }[] = [];
  json.occurrences.forEach((occurrence, i) => {
    const mesh = occurrence.name === "Group#63" ? json.meshes[occurrence.mesh ?? -1] : undefined;
    if (!mesh) return;
    const { positions, uvs, indices, material: materials, side } = meshData(bin, mesh);
    for (let t = 0; t < mesh.triangles; t++) {
      if (materials[t] !== material || side[t] !== 0) continue;
      for (const vertex of indices.subarray(t * 3, t * 3 + 3)) {
        points.push({ height: apply(world[i]!, [...positions.subarray(vertex * 3, vertex * 3 + 3)])[2]!, v: uvs[vertex * 2 + 1]! });
      }
    }
  });
  const heights = points.map(({ height }) => height);
  const bottom = points[heights.indexOf(Math.min(...heights))];
  assert.ok(bottom && Math.max(...heights) - bottom.height > 0.1, "the panel is there, upright");
  for (const { height, v } of points) near(v - bottom.v, (height - bottom.height) / repeatM, 0.02, `v ${height - bottom.height} m above the bottom`);
});
