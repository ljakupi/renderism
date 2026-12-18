// Issue #152: the surfaces of a SketchUp file in the scene contract, in small files written here: normals at
// hard and smooth edges, faces in the same place, triangles without a surface, which way up a texture is, and
// paint the file does not describe. The contract is at the top of skp-scene.test.ts.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import sharp from "sharp";
import { allNear, type Folder, imported, meshData, NO_MATERIAL, PATIENT, temporaryData } from "./support/skp-scene.ts";
import { box, changeScene, KEEPS, m, newModel, rewrite } from "./support/skp-writer.ts";

const { remove } = temporaryData("skp-scene-surfaces");
const core = await import("@renderism/core");
after(() => {
  core.closeDb();
  remove();
});

/** The elements of the one mesh of a file. */
function onlyMesh({ json, bin }: Folder) {
  const [mesh, ...more] = json.meshes;
  assert.ok(mesh && more.length === 0, "one mesh");
  return { ...mesh, ...meshData(bin, mesh) };
}

// ---------------------------------------------------------------------------------------------
// Normals

const RISE = 0.2;
const SLOPE = Math.hypot(1, RISE);
/** The normals of a low gable roof, 1 m to each side of its ridge: of its left and its right face. */
const [LEFT, RIGHT] = [[-RISE / SLOPE, 0, 1 / SLOPE], [RISE / SLOPE, 0, 1 / SLOPE]];

/** The normals on the front of the roof, at the ridge and at the eaves, by the side of the ridge they are on. */
async function roofNormals(smoothEdges: boolean) {
  const model = newModel();
  model.addGroup("Roof", (group) => {
    group.addFace([m(0, 0, 0), m(1, 0, RISE), m(1, 2, RISE), m(0, 2, 0)], { smoothEdges });
    group.addFace([m(1, 0, RISE), m(2, 0, 0), m(2, 2, 0), m(1, 2, RISE)], { smoothEdges });
  });
  const folder = await imported(model.toBytes());
  assert.equal(folder.json.capabilities.smoothing, "read");
  const { positions, normals, indices, side, triangles } = onlyMesh(folder);
  assert.ok(normals, "the mesh has normals");
  const found = { ridge: { left: [] as number[][], right: [] as number[][] }, eaves: { left: [] as number[][], right: [] as number[][] } };
  for (let t = 0; t < triangles; t++) {
    if (side[t] !== 0) continue;
    const corners = [...indices.subarray(t * 3, t * 3 + 3)];
    const face = corners.some((vertex) => positions[vertex * 3]! < 0.5) ? "left" : "right";
    for (const vertex of corners) {
      const at = Math.abs(positions[vertex * 3]! - 1) < 1e-4 ? "ridge" : "eaves";
      found[at][face].push([...normals.subarray(vertex * 3, vertex * 3 + 3)]);
    }
  }
  for (const list of [found.ridge.left, found.ridge.right, found.eaves.left, found.eaves.right]) assert.ok(list.length >= 2);
  return found;
}
const allAre = (normals: number[][], expected: number[], what: string) => normals.forEach((normal) => allNear(normal, expected, 1e-4, what));

test("at a hard edge each face keeps its own normal", PATIENT, async () => {
  const { ridge, eaves } = await roofNormals(false);
  allAre([...ridge.left, ...eaves.left], LEFT!, "the left face");
  allAre([...ridge.right, ...eaves.right], RIGHT!, "the right face");
});

test("at a smooth edge both faces have the average of their normals; away from it each keeps its own", PATIENT, async () => {
  const { ridge, eaves } = await roofNormals(true);
  allAre([...ridge.left, ...ridge.right], [0, 0, 1], "at the ridge");
  allAre(eaves.left, LEFT!, "the left eaves");
  allAre(eaves.right, RIGHT!, "the right eaves");
});

// ---------------------------------------------------------------------------------------------
// Faces and triangles

test("two faces drawn in the same place stay two source faces, each with its own paint on both sides", PATIENT, async () => {
  const model = newModel();
  const [oak, red, blue, green] = ["Oak", "Red", "Blue", "Green"].map((name, i) => model.addMaterial(name, [40 + i * 50, 80, 120]));
  const outline = [m(0, 0, 0), m(1, 0, 0), m(1, 1, 0), m(0, 1, 0)];
  model.addGroup("Twice", (group) => {
    group.addFace(outline, { material: oak!, backMaterial: red! });
    group.addFace(outline, { material: blue!, backMaterial: green! });
  });
  const folder = await imported(model.toBytes());
  const { triangles, sourceFace, side, material } = onlyMesh(folder);
  const paint = new Map<number, [Set<string>, Set<string>]>();
  for (let t = 0; t < triangles; t++) {
    const sides = paint.get(sourceFace[t]!) ?? [new Set(), new Set()];
    paint.set(sourceFace[t]!, sides);
    sides[side[t] as 0 | 1].add(folder.json.materials[material[t]!]?.name ?? "none");
  }
  assert.equal(triangles, 8);
  assert.deepEqual([...paint.values()].map((sides) => sides.map((names) => [...names].join("+")).join(" / ")).sort(), ["Blue / Green", "Oak / Red"]);
});

test("a triangle whose corners are in one line is left out, on both sides, and counted in skipped; a millimetre-thin one is kept", PATIENT, async () => {
  const withSliver = async (height: number) => {
    const model = newModel();
    model.addGroup("Slivers", (group) => {
      box(group, [1, 1, 1], undefined, [5, 0, 0]);
      group.addFace([m(0, 0, 0), m(2, 0, 0), m(1, height, 0)]);
    });
    const folder = await imported(model.toBytes());
    return { triangles: onlyMesh(folder).triangles, skipped: folder.record.skipped.filter(({ what }) => /triangle/i.test(what)).map(({ count }) => count) };
  };
  assert.deepEqual(await withSliver(1e-7), { triangles: 24, skipped: [2] });
  assert.deepEqual(await withSliver(0.001), { triangles: 26, skipped: [] });
});

test("v = 0 is at the bottom of the texture image and grows upwards: half a metre up a wall, with 2 m to one repeat, v is a quarter", PATIENT, async () => {
  const image = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#b04020" } }).png().toBuffer();
  const model = newModel();
  const bricks = model.addTextureMaterial("Bricks", image, { appliedWidth: 2 / 0.0254, appliedHeight: 2 / 0.0254 });
  model.addGroup("Wall", (group) => group.addFace([m(0, 0, 0), m(1, 0, 0), m(1, 0, 0.5), m(0, 0, 0.5)], { material: bricks }));
  const folder = await imported(model.toBytes());
  allNear(folder.json.materials[0]?.texture?.repeatM ?? [], [2, 2], 1e-4, "repeatM");
  const { positions, uvs, indices, material, triangles } = onlyMesh(folder);
  let corners = 0;
  for (let t = 0; t < triangles; t++) {
    if (material[t] === NO_MATERIAL) continue;
    for (const vertex of indices.subarray(t * 3, t * 3 + 3)) {
      corners++;
      allNear([...uvs.subarray(vertex * 2, vertex * 2 + 2)], [positions[vertex * 3]! / 2, positions[vertex * 3 + 2]! / 2], 1e-4, "u, v");
    }
  }
  assert.equal(corners, 6, "the painted side");
});

// ---------------------------------------------------------------------------------------------
// Paint the file does not describe

test("a material that faces name and the file does not describe gives the hold material-unmatched for the views that show it, and for no other", PATIENT, async () => {
  const model = newModel();
  const oak = model.addMaterial("Oak", [150, 111, 51]);
  const red = model.addMaterial("Red", [200, 20, 20]);
  const away = model.addLayer("Away");
  model.addGroup("Bench", (group) => box(group, [1, 1, 1], { material: oak }));
  model.addGroup("Gate", (group) => box(group, [1, 1, 1], { material: red }), { layer: away, translation: m(3, 0, 0) });
  model.addScene("Shows the gate", m(2, -8, 1.6), m(2, 0, 0.5), { fov: 40 });
  model.addScene("Without the gate", m(2, -8, 1.6), m(2, 0, 0.5), { fov: 40, hiddenLayers: [away] });
  for (const name of ["Shows the gate", "Without the gate"]) changeScene(model, name, { keeps: KEEPS.camera | KEEPS.tags });
  const whole = model.toBytes();
  // The description of "Red" is taken out; the gate's faces still name it.
  const bytes = await rewrite(whole, (entry) => (entry.name === "materials/Red/material.xml" ? { ...entry, name: "materials/Red/notes.txt" } : entry));
  const { json, findings } = await imported(bytes);
  const shows = json.views.find(({ name }) => name === "Shows the gate");
  assert.ok(shows && json.views.length === 2);
  assert.deepEqual(findings.filter(({ code }) => code === "material-unmatched").map(({ severity, views }) => [severity, views]), [["hold", [shows.id]]]);
});
