// Issue #150, design notes: readScene refuses a scene beyond the limits (100,000 occurrences,
// 50,000,000 placed triangles, 10,000 materials, scene.bin of 4 GiB), and a placement farther than
// 1,000,000 m from the origin. Each limit is tested on both sides.
import assert from "node:assert/strict";
import { closeSync, openSync, rmSync, ftruncateSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { buildScene, cubeMesh, cubeScene, IDENTITY, NO_MATERIAL, temporaryFolder, writeSceneFolder, type MeshSpec, type SceneFiles } from "./support/scene-files.ts";

const load = () => import("../src/index.ts");
const folders: string[] = [];
after(() => { for (const folder of folders) rmSync(folder, { recursive: true, force: true }); });
function folderWith(scene: SceneFiles) {
  const folder = temporaryFolder();
  folders.push(folder);
  writeSceneFolder(folder, scene);
  return folder;
}
async function assertRefused(folder: string, code: string) {
  const { readScene } = await load();
  await assert.rejects(async () => readScene(folder), (error: unknown) => {
    assert.ok(error instanceof Error && "code" in error, `refused with an error that has a code: ${String(error)}`);
    assert.equal(error.code, code, `refused with ${String(error.code)}: ${error.message}`);
    return true;
  });
}
const placements = (count: number, mesh: number | null) =>
  Array.from({ length: count }, (_, i) => ({ name: `Part ${i}`, parent: null, matrix: IDENTITY, mesh }));

/** A strip of `triangles` triangles: a fan round vertex 0. */
function strip(triangles: number): MeshSpec {
  const positions: number[] = [0, 0, 0];
  for (let i = 0; i <= triangles; i++) positions.push(Math.cos(i / triangles), Math.sin(i / triangles), 0);
  const indices: number[] = [];
  for (let i = 1; i <= triangles; i++) indices.push(0, i, i + 1);
  return { name: "Strip", positions, indices, material: new Array(triangles).fill(NO_MATERIAL), side: new Array(triangles).fill(0) };
}

test("100,000 occurrences are read; 100,001 are refused as too large", async () => {
  const { readScene } = await load();
  const { scene } = await readScene(folderWith(buildScene({ meshes: [cubeMesh()], occurrences: placements(100_000, null) })));
  assert.equal(scene.occurrences.length, 100_000);
  await assertRefused(folderWith(buildScene({ meshes: [cubeMesh()], occurrences: placements(100_001, null) })), "scene-too-large");
});

test("10,000 materials are read; 10,001 are refused as too large", async () => {
  const { readScene } = await load();
  const one = { occurrences: placements(1, 0) };
  const { scene } = await readScene(folderWith(buildScene({ meshes: [cubeMesh()], ...one, materialCount: 10_000 })));
  assert.equal(scene.materials.length, 10_000);
  await assertRefused(folderWith(buildScene({ meshes: [cubeMesh()], ...one, materialCount: 10_001 })), "scene-too-large");
});

test("49,999,800 placed triangles are read; 50,000,301 are refused as too large", async () => {
  const { readScene } = await load();
  // 501 triangles placed 99,800 times, and 99,801 times: both within the limit of occurrences.
  await readScene(folderWith(buildScene({ meshes: [strip(501)], occurrences: placements(99_800, 0) })));
  await assertRefused(folderWith(buildScene({ meshes: [strip(501)], occurrences: placements(99_801, 0) })), "scene-too-large");
});

test("a scene.bin of 4 GiB is read; one of 4 GiB and 1 byte is refused as too large", async () => {
  const { readScene } = await load();
  // Sparse files: the cube's buffers at the start, nothing written after them.
  const sized = (bytes: number) => {
    const folder = folderWith(cubeScene());
    const handle = openSync(join(folder, "scene.bin"), "r+");
    ftruncateSync(handle, bytes);
    closeSync(handle);
    return folder;
  };
  await readScene(sized(4 * 1024 ** 3));
  await assertRefused(sized(4 * 1024 ** 3 + 1), "scene-too-large");
});

test("an occurrence that reaches 1,000,000 m from the origin is read; one placed 1,000,001 m away is refused", async () => {
  const { readScene } = await load();
  const placedAt = (axis: 3 | 7 | 11, metres: number) => {
    const matrix = [...IDENTITY];
    matrix[axis] = metres;
    return folderWith(buildScene({ meshes: [cubeMesh()], occurrences: [{ name: "Far shed", parent: null, matrix, mesh: 0 }] }));
  };
  await readScene(placedAt(3, 999_999)); // the cube is 1 m wide, so its far side is at 1,000,000 m (#177)
  await readScene(placedAt(11, -1_000_000));
  await assertRefused(placedAt(3, 1_000_001), "buffer-invalid");
  await assertRefused(placedAt(7, -1_000_001), "buffer-invalid");
  await assertRefused(placedAt(11, 1_000_001), "buffer-invalid");
});
