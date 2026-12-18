// Issue #174 (follow-ups from the review of #150), items 2 to 5: what readScene and frameSize refuse.
//   2. The hold singular-transform is not raised for an empty group (no mesh, no children), and the
//      hold for one of two occurrences with the same name says which one, in words an architect can follow.
//   3. frameSize refuses an aspect whose short side would be under 2 px at the given long edge.
//   4. readScene refuses duplicate material, mesh, occurrence or view ids with scene-invalid.
//   5. The 1,000,000 m placement limit applies to the composed world placement of an occurrence
//      (its chain of parents, their scale included), refused with buffer-invalid as the local check is.
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { after, test } from "node:test";
import type { Finding } from "../src/index.ts";
import { buildScene, cubeMesh, cubeScene, IDENTITY, temporaryData, temporaryFolder, writeSceneFolder, type OccurrenceSpec, type SceneFiles } from "./support/scene-files.ts";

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
async function assertRefused(folder: string, code: string, what: string) {
  const { readScene } = await load();
  await assert.rejects(async () => readScene(folder), (error: unknown) => {
    assert.ok(error instanceof Error && "code" in error, `${what}: refused with an error that has a code: ${String(error)}`);
    assert.equal(error.code, code, `${what}: refused with ${String(error.code)}: ${error.message}`);
    return true;
  }, `${what}: refused`);
}
const SQUASHED = new Array(16).fill(0);
/** A row-major matrix that scales by `s` and translates by (x, y, z). */
const placed = (x: number, y = 0, z = 0, s = 1) => [s, 0, 0, x, 0, s, 0, y, 0, 0, s, z, 0, 0, 0, 1];
const sceneOf = (occurrences: OccurrenceSpec[]) => buildScene({ meshes: [cubeMesh()], occurrences });
const singularHolds = (findings: Finding[]) => findings.filter((f) => f.code === "singular-transform");

// ---------------------------------------------------------------------------------------------
// 2. singular-transform

test("2: an occurrence with determinant 0, no mesh and no children raises no hold", async () => {
  const { readScene } = await load();
  const { findings } = await readScene(folderWith(sceneOf([
    { name: "House", parent: null, matrix: IDENTITY, mesh: 0 },
    { name: "Empty group", parent: null, matrix: SQUASHED, mesh: null },
  ])));
  assert.deepEqual(singularHolds(findings), [], JSON.stringify(findings));
});

test("2: an empty group with determinant 0 that is the last occurrence, after a sibling with children, raises no hold", async () => {
  const { readScene } = await load();
  const { findings } = await readScene(folderWith(sceneOf([
    { name: "Floor", parent: null, matrix: IDENTITY, mesh: null },
    { name: "Wall", parent: 0, matrix: IDENTITY, mesh: 0 },
    { name: "Empty group", parent: null, matrix: SQUASHED, mesh: null },
  ])));
  assert.deepEqual(singularHolds(findings), [], JSON.stringify(findings));
});

test("2: a group with determinant 0 and no mesh of its own, whose child has a mesh, still raises the hold (regression guard)", async () => {
  const { readScene } = await load();
  const { findings } = await readScene(folderWith(sceneOf([
    { name: "Squashed stair", parent: null, matrix: SQUASHED, mesh: null },
    { name: "Step", parent: 0, matrix: IDENTITY, mesh: 0 },
  ])));
  const holds = singularHolds(findings);
  assert.ok(holds.length >= 1, `the group squashes the geometry under it: ${JSON.stringify(findings)}`);
  assert.ok(holds.every((h) => h.severity === "hold"));
});

test("2: a mesh occurrence with determinant 0 and no children still raises the hold (regression guard)", async () => {
  const { readScene } = await load();
  const { findings } = await readScene(folderWith(sceneOf([{ name: "Broken stair", parent: null, matrix: SQUASHED, mesh: 0 }])));
  assert.equal(singularHolds(findings).length, 1, JSON.stringify(findings));
});

test("2: the hold for one of two same-named occurrences identifies which one, in words an architect can follow", async () => {
  const { readScene } = await load();
  const scene = sceneOf([
    { name: "North wing", parent: null, matrix: IDENTITY, mesh: null },
    { name: "South wing", parent: null, matrix: IDENTITY, mesh: null },
    { name: "Stair", parent: 0, matrix: IDENTITY, mesh: 0 },
    { name: "Stair", parent: 1, matrix: SQUASHED, mesh: 0 },
  ]);
  scene.json.occurrences[2]!.sourcePath = "/North wing/Stair";
  scene.json.occurrences[3]!.sourcePath = "/South wing/Stair";
  const { findings } = await readScene(folderWith(scene));
  const holds = singularHolds(findings);
  assert.equal(holds.length, 1, JSON.stringify(findings));
  const words = `${holds[0]!.message} ${holds[0]!.resolve}`;
  assert.match(words, /Stair/);
  assert.match(words, /South wing/, `says which Stair: ${words}`);
  assert.doesNotMatch(words, /North wing/, `does not point at the other Stair: ${words}`);
  assert.doesNotMatch(words, /occurrence|sourcePath|matrix|determinant/i, `in plain words: ${words}`);
});

test("2: a group with determinant 0 whose children and grandchildren have no geometry raises no hold", async () => {
  const { readScene } = await load();
  const { findings } = await readScene(folderWith(sceneOf([
    { name: "House", parent: null, matrix: IDENTITY, mesh: 0 },
    { name: "Squashed group", parent: null, matrix: SQUASHED, mesh: null },
    { name: "Empty part", parent: 1, matrix: IDENTITY, mesh: null },
    { name: "Empty subgroup", parent: 1, matrix: IDENTITY, mesh: null },
    { name: "Empty inner part", parent: 3, matrix: IDENTITY, mesh: null },
  ])));
  assert.deepEqual(singularHolds(findings), [], JSON.stringify(findings));
});

test("2: of two same-named parts in two same-named groups, the hold for one is not the hold the other would get", async () => {
  const { readScene } = await load();
  /** Two groups “Wing”, each with a “Stair”; the stair of the group at `squashed` (0 or 1) is squashed flat. */
  const twins = (squashed: 0 | 1) => {
    const scene = sceneOf([
      { name: "Wing", parent: null, matrix: IDENTITY, mesh: null },
      { name: "Wing", parent: null, matrix: placed(20), mesh: null },
      { name: "Stair", parent: 0, matrix: squashed === 0 ? SQUASHED : IDENTITY, mesh: 0 },
      { name: "Stair", parent: 1, matrix: squashed === 1 ? SQUASHED : IDENTITY, mesh: 0 },
    ]);
    scene.json.occurrences[0]!.sourcePath = "/12";
    scene.json.occurrences[1]!.sourcePath = "/13";
    scene.json.occurrences[2]!.sourcePath = "/12/40";
    scene.json.occurrences[3]!.sourcePath = "/13/40";
    return scene;
  };
  const words: string[] = [];
  for (const squashed of [0, 1] as const) {
    const holds = singularHolds((await readScene(folderWith(twins(squashed)))).findings);
    assert.equal(holds.length, 1, JSON.stringify(holds));
    words.push(`${holds[0]!.message} ${holds[0]!.resolve}`);
    assert.match(words.at(-1)!, /Stair/);
    assert.doesNotMatch(words.at(-1)!, /occurrence|sourcePath|matrix|determinant/i, `in plain words: ${words.at(-1)}`);
  }
  assert.notEqual(words[0], words[1], "the two holds say which Stair each is");
});

// ---------------------------------------------------------------------------------------------
// 3. frameSize

test("3: frameSize refuses an aspect whose short side would be under 2 px: 10000:1 at 1400 (the issue's case) and 1:10000", async () => {
  const { frameSize } = await load();
  assert.throws(() => frameSize([10000, 1], 1400), "10000:1 at 1400 gives a height of 0");
  assert.throws(() => frameSize([1, 10000], 1400), "1:10000 at 1400 gives a width of 0");
  assert.throws(() => frameSize([1500, 1], 1400), "1500:1 at 1400 gives a height under 1 px");
  assert.throws(() => frameSize([4000, 1], 3840), "4000:1 at 3840 gives a height under 1 px");
});

test("3: frameSize accepts an aspect whose short side is exactly 2 px at the given long edge", async () => {
  const { frameSize } = await load();
  assert.deepEqual(frameSize([700, 1], 1400), { width: 1400, height: 2 });
  assert.deepEqual(frameSize([1, 700], 1400), { width: 2, height: 1400 });
  assert.deepEqual(frameSize([1920, 1], 3840), { width: 3840, height: 2 });
});

// ---------------------------------------------------------------------------------------------
// 4. duplicate ids

test("4: readScene refuses a scene with two occurrences sharing an id, with scene-invalid", async () => {
  const scene = sceneOf([
    { name: "Garden wall", parent: null, matrix: IDENTITY, mesh: 0 },
    { name: "Shed", parent: null, matrix: placed(3), mesh: 0 },
  ]);
  scene.json.occurrences[1]!.id = scene.json.occurrences[0]!.id;
  await assertRefused(folderWith(scene), "scene-invalid", "two occurrences with one id");
});

test("4: readScene refuses a scene with two materials sharing an id, with scene-invalid", async () => {
  const scene = buildScene({ meshes: [cubeMesh()], occurrences: [{ name: "Cube", parent: null, matrix: IDENTITY, mesh: 0 }], materialCount: 2 });
  scene.json.materials[1]!.id = scene.json.materials[0]!.id;
  await assertRefused(folderWith(scene), "scene-invalid", "two materials with one id");
});

test("4: readScene refuses a scene with two meshes sharing an id, with scene-invalid", async () => {
  const scene = buildScene({ meshes: [cubeMesh(), cubeMesh()], occurrences: [
    { name: "Cube", parent: null, matrix: IDENTITY, mesh: 0 },
    { name: "Other cube", parent: null, matrix: placed(3), mesh: 1 },
  ] });
  scene.json.meshes[1]!.id = scene.json.meshes[0]!.id;
  await assertRefused(folderWith(scene), "scene-invalid", "two meshes with one id");
});

test("4: readScene refuses a scene with two views sharing an id, with scene-invalid", async () => {
  const scene = cubeScene();
  scene.json.views.push({ ...structuredClone(scene.json.views[0]!), name: "Garden" });
  assert.equal(scene.json.views[1]!.id, scene.json.views[0]!.id);
  await assertRefused(folderWith(scene), "scene-invalid", "two views with one id");
});

test("4: two of each with their own ids are read, and same names with different ids are not refused (regression guard)", async () => {
  const { readScene } = await load();
  const scene = buildScene({ meshes: [cubeMesh(), cubeMesh()], materialCount: 2, occurrences: [
    { name: "Cube", parent: null, matrix: IDENTITY, mesh: 0 },
    { name: "Cube", parent: null, matrix: placed(3), mesh: 1 },
  ] });
  scene.json.views.push({ ...structuredClone(scene.json.views[0]!), id: "view-1" });
  const { scene: read } = await readScene(folderWith(scene));
  assert.deepEqual(read.occurrences.map((o) => o.id), ["occurrence-0", "occurrence-1"]);
  assert.deepEqual(read.views.map((v) => v.id), ["view-0", "view-1"]);
  assert.deepEqual(read.meshes.map((m) => m.id), ["mesh-0", "mesh-1"]);
  assert.deepEqual(read.materials.map((m) => m.id), ["material-0", "material-1"]);
});

// ---------------------------------------------------------------------------------------------
// 5. world placement

test("5: readScene refuses a child whose own translation is under 1,000,000 m but whose world position, through its parent, is beyond it", async () => {
  await assertRefused(folderWith(sceneOf([
    { name: "Site", parent: null, matrix: placed(600_000), mesh: null },
    { name: "House", parent: 0, matrix: placed(600_000), mesh: 0 },
  ])), "buffer-invalid", "x: 600,000 m + 600,000 m");
  await assertRefused(folderWith(sceneOf([
    { name: "Site", parent: null, matrix: placed(0, 0, -700_000), mesh: null },
    { name: "House", parent: 0, matrix: placed(0, 0, -300_001), mesh: 0 },
  ])), "buffer-invalid", "z: -700,000 m - 300,001 m");
});

test("5: a chain of three parents that together place geometry beyond 1,000,000 m is refused", async () => {
  await assertRefused(folderWith(sceneOf([
    { name: "District", parent: null, matrix: placed(0, 400_000), mesh: null },
    { name: "Site", parent: 0, matrix: placed(0, 400_000), mesh: null },
    { name: "Block", parent: 1, matrix: placed(0, 100_000), mesh: null },
    { name: "House", parent: 2, matrix: placed(0, 100_001), mesh: 0 },
  ])), "buffer-invalid", "y: four steps adding up to 1,000,001 m");
});

test("5: a parent's scale that places its child beyond 1,000,000 m is refused; exactly 1,000,000 m is read", async () => {
  const { readScene } = await load();
  await assertRefused(folderWith(sceneOf([
    { name: "Scaled site", parent: null, matrix: placed(0, 0, 0, 2), mesh: null },
    { name: "House", parent: 0, matrix: placed(500_000.5), mesh: 0 },
  ])), "buffer-invalid", "scale 2 × 500,000.5 m");
  const { scene } = await readScene(folderWith(sceneOf([
    { name: "Scaled site", parent: null, matrix: placed(0, 0, 0, 2), mesh: null },
    { name: "House", parent: 0, matrix: placed(499_999), mesh: 0 }, // 1 m wide: its far side is at 2 × 500,000 m (#177)
  ])));
  assert.equal(scene.occurrences.length, 2);
});

test("5: a child whose parent brings it back within 1,000,000 m is read", async () => {
  const { readScene } = await load();
  const { scene } = await readScene(folderWith(sceneOf([
    { name: "Site", parent: null, matrix: placed(600_000), mesh: null },
    { name: "House", parent: 0, matrix: placed(-100_000), mesh: 0 },
    { name: "Shed", parent: 0, matrix: placed(399_999), mesh: 0 }, // its far side is at exactly 1,000,000 m (#177)
  ])));
  assert.equal(scene.occurrences.length, 3);
});

test("5: a world placement that overflows to Infinity through its parents is refused", async () => {
  const big = [1e308, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  await assertRefused(folderWith(sceneOf([
    { name: "Huge", parent: null, matrix: big, mesh: null },
    { name: "Huger", parent: 0, matrix: big, mesh: null },
    { name: "House", parent: 1, matrix: placed(1), mesh: 0 },
  ])), "buffer-invalid", "1e308 × 1e308 × 1 m");
});

test("5: a world placement that comes out as NaN through its parents is refused", async () => {
  // The parents together give a first row of (Infinity, -Infinity): the child's 1 m along x and 1 m along y make Infinity - Infinity.
  await assertRefused(folderWith(sceneOf([
    { name: "Sheared", parent: null, matrix: [1e308, 1e308, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], mesh: null },
    { name: "Mirrored", parent: 0, matrix: [1e308, 0, 0, 0, 0, -1e308, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], mesh: null },
    { name: "House", parent: 1, matrix: placed(1, 1), mesh: 0 },
  ])), "buffer-invalid", "Infinity - Infinity");
});
