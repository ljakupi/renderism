// Issue #177 (follow-ups from the reviews of #173 and #174), items 1 to 4: what readScene refuses and
// how it names a part.
//   1. A vertex of a placed mesh beyond 1,000,000 m, measured where the occurrence's world matrix puts it,
//      is refused with buffer-invalid. The vertices decide, not the corners of a box round them.
//   2. A view whose hiddenOccurrences names an id that is not an occurrence is refused with scene-invalid.
//   3. Two same-named parts in same-named groups are told apart by something that does not follow the order
//      of scene.json: the source path, or where the part is (its place in the model, in metres).
//   4. The check's work grows linearly with the number of same-named squashed parts.
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { after, test } from "node:test";
import type { Finding } from "../src/index.ts";
import { buildScene, cubeMesh, cubeScene, IDENTITY, INTERNAL_WORDS, NO_MATERIAL, temporaryData, temporaryFolder, writeSceneFolder, type MeshSpec, type OccurrenceSpec, type SceneFiles } from "./support/scene-files.ts";

const { remove } = temporaryData();
const load = () => import("../src/index.ts");
const folders: string[] = [];
after(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
  remove();
});
function folderWith(scene: SceneFiles) {
  const folder = temporaryFolder();
  folders.push(folder);
  writeSceneFolder(folder, scene);
  return folder;
}
async function assertRefused(scene: SceneFiles, code: string) {
  const { readScene } = await load();
  const folder = folderWith(scene);
  await assert.rejects(async () => readScene(folder), (error: unknown) => {
    assert.ok(error instanceof Error && "code" in error && "reason" in error, `refused with a code and a reason: ${String(error)}`);
    assert.equal(error.code, code, `refused with ${String(error.code)}: ${error.message}`);
    assert.match(String(error.reason), /^[A-Z].{14,}[.!]$/s, "the reason is a sentence");
    assert.doesNotMatch(String(error.reason), INTERNAL_WORDS, "in plain words");
    return true;
  });
}

/** A row-major matrix that scales each axis and translates by (x, y, z). */
const scaled = (sx: number, sy: number, sz: number, [x, y, z] = [0, 0, 0]) => [sx, 0, 0, x!, 0, sy, 0, y!, 0, 0, sz, z!, 0, 0, 0, 1];
/** One triangle with these corners, in the mesh's own metres. */
const triangle = (...positions: number[]): MeshSpec => ({ name: "Triangle", positions, indices: [0, 1, 2], material: [NO_MATERIAL], side: [0] });
const one = (mesh: MeshSpec, matrix: number[]) => buildScene({ meshes: [mesh], occurrences: [{ name: "Tower", parent: null, matrix, mesh: 0 }] });

// ---------------------------------------------------------------------------------------------
// 1. scaled geometry

const REACHES_1000 = () => triangle(0, 0, 0, 1000, 0, 0, 0, 10, 0);

test("1: an occurrence at the origin scaled by 10,000, whose mesh has a vertex at 1,000 m, is refused", async () => {
  await assertRefused(one(REACHES_1000(), scaled(1e4, 1e4, 1e4)), "buffer-invalid");
});

for (const [axis, at] of [["x", 0], ["y", 1], ["z", 2]] as const) {
  for (const sign of [1, -1]) {
    test(`1: a scaled vertex at exactly ${sign * 1_000_000} m along ${axis} is read; one just beyond is refused`, async () => {
      const { readScene } = await load();
      const reaching = (metres: number) => {
        const mesh = triangle(0, 0, 0, 0, 0, 0, 1, 1, 1);
        mesh.positions[3 + at] = sign * metres;
        return one(mesh, scaled(1e4, 1e4, 1e4));
      };
      assert.equal((await readScene(folderWith(reaching(100)))).scene.occurrences.length, 1);
      await assertRefused(reaching(100.01), "buffer-invalid");
    });
  }
}

test("1: the scale of a parent counts: a child that is not scaled itself is refused when its vertices land beyond the limit", async () => {
  await assertRefused(buildScene({ meshes: [REACHES_1000()], occurrences: [
    { name: "Scaled site", parent: null, matrix: scaled(1e4, 1e4, 1e4), mesh: null },
    { name: "Tower", parent: 0, matrix: IDENTITY, mesh: 0 },
  ] }), "buffer-invalid");
});

test("1: a parent's scale that brings a child's vertices back within the limit is read (regression guard)", async () => {
  const { readScene } = await load();
  const { scene } = await readScene(folderWith(buildScene({ meshes: [REACHES_1000()], occurrences: [
    { name: "Reduced site", parent: null, matrix: scaled(1e-4, 1e-4, 1e-4), mesh: null },
    { name: "Tower", parent: 0, matrix: scaled(1e4, 1e4, 1e4), mesh: 0 },
  ] })));
  assert.equal(scene.occurrences.length, 2);
});

test("1: translation and size add up: a part placed 999,999 m away is read when it is 1 m long and refused when it is 2 m long", async () => {
  const { readScene } = await load();
  const long = (metres: number) => one(triangle(0, 0, 0, metres, 0, 0, 0, 1, 0), scaled(1, 1, 1, [999_999, 0, 0]));
  assert.equal((await readScene(folderWith(long(1)))).scene.occurrences.length, 1);
  await assertRefused(long(2), "buffer-invalid");
});

test("1: of one mesh placed twice, the placement that carries it beyond the limit is refused, whichever comes first", async () => {
  const near: OccurrenceSpec = { name: "Near", parent: null, matrix: IDENTITY, mesh: 0 };
  const far: OccurrenceSpec = { name: "Far", parent: null, matrix: scaled(1e4, 1e4, 1e4), mesh: 0 };
  await assertRefused(buildScene({ meshes: [REACHES_1000()], occurrences: [near, far] }), "buffer-invalid");
  await assertRefused(buildScene({ meshes: [REACHES_1000()], occurrences: [far, near] }), "buffer-invalid");
});

test("1: each occurrence is checked with its own mesh: a small mesh scaled by 10,000 beside a large mesh that is not scaled is read (regression guard)", async () => {
  const { readScene } = await load();
  const { scene } = await readScene(folderWith(buildScene({ meshes: [cubeMesh(), REACHES_1000()], occurrences: [
    { name: "Scaled cube", parent: null, matrix: scaled(1e4, 1e4, 1e4), mesh: 0 },
    { name: "Terrain", parent: null, matrix: IDENTITY, mesh: 1 },
  ] })));
  assert.equal(scene.occurrences.length, 2);
});

test("1: a very large scale along an axis the mesh does not extend in moves nothing beyond the limit and is read (regression guard)", async () => {
  const { readScene } = await load();
  const { scene } = await readScene(folderWith(one(triangle(0, 0, 0, 5, 0, 0, 0, 5, 0), scaled(1, 1, 1e7))));
  assert.equal(scene.occurrences.length, 1);
});

/** Turned 45° about the vertical and scaled by 1,000. */
const TURNED = (() => {
  const s = 1000 * Math.SQRT1_2;
  return [s, -s, 0, 0, s, s, 0, 0, 0, 0, 1000, 0, 0, 0, 0, 1];
})();

test("1: a turned and scaled mesh whose vertices all stay within the limit is read, though a corner of the box round them does not (regression guard)", async () => {
  const { readScene } = await load();
  // A diamond: its vertices come out about 636,396 m along x and y; the box's corner (900, 900) would be at y = 1,272,792 m.
  const diamond: MeshSpec = { name: "Diamond", positions: [900, 0, 0, 0, 900, 0, -900, 0, 0, 0, -900, 0], indices: [0, 1, 2, 0, 2, 3], material: [0, 0], side: [0, 0] };
  const { scene } = await readScene(folderWith(one(diamond, TURNED)));
  assert.equal(scene.occurrences.length, 1);
});

test("1: the same turned and scaled mesh with a vertex in that corner is refused", async () => {
  const square: MeshSpec = { name: "Square", positions: [900, 900, 0, -900, 900, 0, -900, -900, 0, 900, -900, 0], indices: [0, 1, 2, 0, 2, 3], material: [0, 0], side: [0, 0] };
  await assertRefused(one(square, TURNED), "buffer-invalid");
});

test("1: a vertex whose world position is not a number is refused", async () => {
  // Along x: 1e308 × 1,000 - 1e308 × 1,000, each of which overflows: Infinity - Infinity. The translation is 0.
  await assertRefused(one(triangle(0, 0, 0, 1000, 1000, 0, 0, 1, 0), [1e308, -1e308, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), "buffer-invalid");
});

// ---------------------------------------------------------------------------------------------
// 2. hiddenOccurrences

const twoParts = () => buildScene({ meshes: [cubeMesh()], occurrences: [
  { name: "House", parent: null, matrix: IDENTITY, mesh: 0 },
  { name: "Shed", parent: null, matrix: scaled(1, 1, 1, [3, 0, 0]), mesh: 0 },
] });

for (const [what, id] of [["an id nothing has", "occurrence-2"], ["the id of a mesh", "mesh-0"], ["a part's name", "Shed"], ["an empty id", ""]] as const) {
  test(`2: a view that hides ${what} is refused with scene-invalid`, async () => {
    const scene = twoParts();
    scene.json.views[0]!.hiddenOccurrences = [id];
    await assertRefused(scene, "scene-invalid");
  });
}

test("2: one unknown id after known ones, in a view that is not the first, is refused with scene-invalid", async () => {
  const scene = twoParts();
  scene.json.views.push({ ...structuredClone(scene.json.views[0]!), id: "view-1", name: "Garden", hiddenOccurrences: ["occurrence-0", "occurrence-1", "occurrence-7"] });
  await assertRefused(scene, "scene-invalid");
});

test("2: views that hide parts of the scene, or none, are read with their lists unchanged (regression guard)", async () => {
  const { readScene } = await load();
  const scene = twoParts();
  scene.json.views.push({ ...structuredClone(scene.json.views[0]!), id: "view-1", name: "Garden", hiddenOccurrences: ["occurrence-1", "occurrence-0"] });
  const { scene: read } = await readScene(folderWith(scene));
  assert.deepEqual(read.views.map((view) => view.hiddenOccurrences), [[], ["occurrence-1", "occurrence-0"]]);
});

test("2: a scene without views is still read (regression guard)", async () => {
  const { readScene } = await load();
  const scene = cubeScene();
  scene.json.views = [];
  assert.deepEqual((await readScene(folderWith(scene))).scene.views, []);
});

// ---------------------------------------------------------------------------------------------
// 3. telling same-named parts apart

type Part = OccurrenceSpec & { sourcePath: string };
/** Ids follow the order of the list, so nothing but the source path and the place stays with a part that moves in it. */
function sceneOfParts(parts: Part[], mesh = cubeMesh()) {
  const scene = buildScene({ meshes: [mesh], occurrences: parts });
  scene.json.occurrences.forEach((occurrence, i) => { occurrence.sourcePath = parts[i]!.sourcePath; });
  return scene;
}
/** A part squashed flat (its size is 0), still standing at `x` metres in its group. */
const flatAt = (x: number) => scaled(0, 0, 0, [x, 0, 0]);
const wing = (sourcePath: string, x: number): Part => ({ name: "Wing", parent: null, matrix: scaled(1, 1, 1, [x, 0, 0]), mesh: null, sourcePath });
const stair = (sourcePath: string, parent: number | null, x: number): Part => ({ name: "Stair", parent, matrix: flatAt(x), mesh: 0, sourcePath });
/** The words of each singular-transform hold, in the order of the findings. */
async function holdsOf(parts: Part[], mesh = cubeMesh()): Promise<string[]> {
  const { readScene } = await load();
  const { findings } = await readScene(folderWith(sceneOfParts(parts, mesh)));
  return findings.filter((f: Finding) => f.code === "singular-transform").map((f) => `${f.message} ${f.resolve}`);
}

// The first stair stands at 30 + 7 = 37 m and is 512/641 in its source; the second at 50 + 8 = 58 m and is 733/864.
const FIRST = /\b37\b|641/;
const SECOND = /\b58\b|864/;

test("3: for two same-named parts in same-named groups, each hold names its part by its source path or its place in the model", async () => {
  const holds = await holdsOf([wing("512", 30), wing("733", 50), stair("512/641", 0, 7), stair("733/864", 1, 8)]);
  assert.equal(holds.length, 2, JSON.stringify(holds));
  const first = holds.filter((words) => FIRST.test(words));
  const second = holds.filter((words) => SECOND.test(words));
  assert.equal(first.length, 1, `one hold names the stair at 37 m, 512/641: ${JSON.stringify(holds)}`);
  assert.equal(second.length, 1, `one hold names the stair at 58 m, 733/864: ${JSON.stringify(holds)}`);
  assert.notEqual(first[0], second[0], "each hold names one of them");
  for (const words of holds) {
    assert.match(words, /Stair/);
    assert.doesNotMatch(words, /occurrence|sourcePath|matrix|determinant|undefined|NaN/i, `in plain words: ${words}`);
  }
});

test("3: the holds are the same whatever the order of the parts in scene.json", async () => {
  const oneWay = await holdsOf([wing("512", 30), wing("733", 50), stair("512/641", 0, 7), stair("733/864", 1, 8)]);
  const otherWay = await holdsOf([wing("733", 50), wing("512", 30), stair("733/864", 0, 8), stair("512/641", 1, 7)]);
  assert.equal(oneWay.length, 2);
  const ofFirst = (holds: string[]) => holds.filter((words) => FIRST.test(words));
  assert.equal(ofFirst(oneWay).length, 1, `the stair at 37 m, 512/641, is named: ${JSON.stringify(oneWay)}`);
  assert.deepEqual(ofFirst(otherWay), ofFirst(oneWay));
  assert.deepEqual([...otherWay].sort(), [...oneWay].sort());
});

test("3: two same-named parts at the same place in same-named groups still get holds that differ", async () => {
  const parts = [wing("512", 30), wing("733", 30), stair("512/641", 0, 7), stair("733/864", 1, 7)];
  const holds = await holdsOf(parts);
  assert.equal(holds.length, 2);
  assert.notEqual(holds[0], holds[1]);
  const swapped = await holdsOf([parts[1]!, parts[0]!, { ...parts[3]!, parent: 0 }, { ...parts[2]!, parent: 1 }]);
  assert.deepEqual(swapped, [holds[1], holds[0]], "each hold follows its part, not the order of scene.json");
});

test("3: two same-named parts in no group are told apart the same way", async () => {
  const holds = await holdsOf([stair("641", null, 37), stair("864", null, 58)]);
  assert.equal(holds.length, 2);
  assert.match(holds[0]!, FIRST);
  assert.doesNotMatch(holds[0]!, SECOND);
  assert.match(holds[1]!, SECOND);
  assert.doesNotMatch(holds[1]!, FIRST);
});

test("3: a part whose name nothing shares is named by its name alone, without its source path or its place (regression guard)", async () => {
  const [words, ...others] = await holdsOf([wing("512", 30), { ...stair("512/641", 0, 7), name: "Chimney" }]);
  assert.deepEqual(others, []);
  assert.match(words!, /“Chimney”/);
  assert.doesNotMatch(words!, /Wing|641|\b37\b/);
});

/** The place a hold gives: the only numbers in its first sentence, as no name or source path below has a digit. */
const placeIn = (words: string) => (words.split(" is scaled")[0]!.match(/[-−]?\d+(?:\.\d+)?/g) ?? []).map((number) => Number(number.replace("−", "-")));
/** The place leads to the part: each of x, y and z is within 1 m of what is drawn of it, from `low` to `high`. */
function assertLeadsTo(words: string, low: number[], high: number[]) {
  const place = placeIn(words);
  assert.equal(place.length, 3, `gives x, y and z: ${words}`);
  for (const [axis, at] of place.entries()) {
    assert.ok(at >= low[axis]! - 1 && at <= high[axis]! + 1, `${"xyz"[axis]} = ${at} m is at the part (${low[axis]} to ${high[axis]} m): ${words}`);
  }
}

test("3: the place given for a squashed group without a mesh of its own is where the parts in it stand, not the group's origin", async () => {
  // Each group is flattened in height at 3 m; its two steps stand 40 m to 45 m along x and 20 m to 21 m along y from its origin.
  const group = (sourcePath: string, x: number): Part => ({ name: "Stair", parent: null, matrix: scaled(1, 1, 0, [x, 0, 3]), mesh: null, sourcePath });
  const step = (sourcePath: string, parent: number, x: number): Part => ({ name: "Step", parent, matrix: scaled(1, 1, 1, [x, 20, 0]), mesh: 0, sourcePath });
  const holds = await holdsOf([group("a", 100), group("b", -300), step("a/c", 0, 40), step("a/d", 0, 44), step("b/c", 1, 40), step("b/d", 1, 44)]);
  assert.equal(holds.length, 2, JSON.stringify(holds));
  assertLeadsTo(holds[0]!, [140, 20, 3], [145, 21, 3]);
  assertLeadsTo(holds[1]!, [-260, 20, 3], [-255, 21, 3]);
});

test("3: the place given for a part whose geometry lies away from its own origin is where the part is seen, not its origin", async () => {
  // The cube is modelled 60 m, 25 m and 8 m from the origin of its part, and the part is flattened along x.
  const cube = cubeMesh();
  const mesh = { ...cube, positions: cube.positions.map((value, i) => value + [60, 25, 8][i % 3]!) };
  const part = (sourcePath: string, y: number): Part => ({ name: "Panel", parent: null, matrix: scaled(0, 1, 1, [10, y, 0]), mesh: 0, sourcePath });
  const holds = await holdsOf([part("a", 100), part("b", -300)], mesh);
  assert.equal(holds.length, 2, JSON.stringify(holds));
  assertLeadsTo(holds[0]!, [10, 125, 8], [10, 126, 9]);
  assertLeadsTo(holds[1]!, [10, -275, 8], [10, -274, 9]);
});

// ---------------------------------------------------------------------------------------------
// 4. many same-named squashed parts

const SHAPES: Record<string, (count: number) => Part[]> = {
  "in no group": (count) => Array.from({ length: count }, (_, i) => stair(`${i}`, null, i)),
  "each in a group of its own, the groups same-named too": (count) => [
    ...Array.from({ length: count / 2 }, (_, i) => wing(`${i}`, i)),
    ...Array.from({ length: count / 2 }, (_, i) => stair(`${i}/1`, i, 1)),
  ],
};
for (const [shape, partsOf] of Object.entries(SHAPES)) {
  test(`4: the work of checking same-named squashed parts (${shape}) grows linearly, up to 100,000 parts`, async () => {
    const { readScene } = await load();
    /** Processor time, not time on the clock, so other programs do not count; the least of `runs`. */
    const work = async (count: number, runs: number) => {
      const parts = partsOf(count);
      const folder = folderWith(sceneOfParts(parts));
      let least = Infinity;
      for (let run = 0; run < runs; run++) {
        const before = process.cpuUsage();
        const { findings } = await readScene(folder);
        const { user, system } = process.cpuUsage(before);
        least = Math.min(least, user + system);
        assert.equal(findings.length, parts.filter((part) => part.mesh !== null).length, "a hold for each squashed part");
      }
      return least;
    };
    // Ten times the parts: about 10 times the work when it grows linearly, about 100 times with the square.
    // The small step comes first, so that a check that grows with the square is found out in seconds.
    const small = await work(2_000, 5);
    const medium = await work(20_000, 1);
    assert.ok(medium < 35 * small, `20,000 parts took ${(medium / small).toFixed(1)} times the work of 2,000`);
    const large = await work(100_000, 1);
    assert.ok(large < 20 * medium, `100,000 parts took ${(large / medium).toFixed(1)} times the work of 20,000`);
  });
}
