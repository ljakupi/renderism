// Issue #150: readScene checks every buffer of a scene folder before anything uses it, and refuses a
// broken one with a finding code (packages/scene/src/buffers.ts). The folders are written byte by byte
// in support/scene-files.ts, so that each test breaks one thing in an otherwise valid cube.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { rmSync } from "node:fs";
import { BROKEN, buildScene, type SceneFiles, cubeMesh, cubeScene, IDENTITY, temporaryFolder, writeSceneFolder } from "./support/scene-files.ts";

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

test("a valid scene is read: its materials, meshes, occurrences and views as written, and no finding", async () => {
  const { readScene } = await load();
  const scene = cubeScene();
  const { scene: read, findings } = await readScene(folderWith(scene));
  assert.equal(read.version, 1);
  assert.deepEqual(read.units, { metresPerUnit: 1, upAxis: "z", sourceUnit: "m", sourceUpAxis: "z" });
  assert.equal(read.meshes.length, 1);
  assert.equal(read.meshes[0]!.vertices, 8);
  assert.equal(read.meshes[0]!.triangles, 12);
  assert.deepEqual(read.occurrences.map((o) => o.name), ["Cube"]);
  assert.deepEqual(read.views.map((v) => v.name), ["Street"]);
  assert.deepEqual(findings, []);
});

for (const [what, broken] of Object.entries(BROKEN)) {
  test(`readScene refuses ${what} with buffer-invalid`, async () => {
    await assertRefused(folderWith(broken()), "buffer-invalid");
  });
}

test("the highest index, the last material, no material (0xFFFFFFFF) and both sides are accepted", async () => {
  const { readScene } = await load();
  // The cube's indices reach vertices - 1, its triangles use material 0 of 1 and 0xFFFFFFFF, and sides 0 and 1.
  const mesh = cubeMesh();
  assert.equal(Math.max(...mesh.indices), mesh.positions.length / 3 - 1);
  const { scene } = await readScene(folderWith(buildScene({ meshes: [mesh], occurrences: [{ name: "Cube", parent: null, matrix: IDENTITY, mesh: 0 }], materialCount: 1 })));
  assert.equal(scene.meshes.length, 1);
});

test("a coordinate of 1,000,000 m is accepted; one of 1,000,001 m is refused", async () => {
  const { readScene } = await load();
  const at = (value: number) => {
    const mesh = cubeMesh();
    mesh.positions[3] = value;
    return folderWith(buildScene({ meshes: [mesh], occurrences: [{ name: "Cube", parent: null, matrix: IDENTITY, mesh: 0 }] }));
  };
  await readScene(at(1_000_000));
  await readScene(at(-1_000_000));
  await assertRefused(at(1_000_001), "buffer-invalid");
  await assertRefused(at(-1_000_001), "buffer-invalid");
});

test("an infinite coordinate is refused", async () => {
  const mesh = cubeMesh();
  mesh.positions[0] = Number.POSITIVE_INFINITY;
  await assertRefused(folderWith(buildScene({ meshes: [mesh], occurrences: [{ name: "Cube", parent: null, matrix: IDENTITY, mesh: 0 }] })), "buffer-invalid");
});

test("a buffer at an offset not aligned to 4 bytes is refused", async () => {
  const scene = cubeScene();
  scene.json.meshes[0]!.buffers.indices.offset += 2;
  await assertRefused(folderWith(scene), "buffer-invalid");
});

test("a buffer whose length is not its count times its element size is refused, also when it lies inside the file", async () => {
  const scene = cubeScene();
  scene.json.meshes[0]!.buffers.positions.length -= 12; // one vertex short; still inside the file
  await assertRefused(folderWith(scene), "buffer-invalid");
});

test("a buffer at an offset far past the file is refused, without the sum going wrong", async () => {
  const scene = cubeScene();
  scene.json.meshes[0]!.buffers.indices.offset = 2 ** 52;
  await assertRefused(folderWith(scene), "buffer-invalid");
});

test("an occurrence whose parent comes after it, or whose mesh does not exist, is refused", async () => {
  const { readScene } = await load();
  const forward = buildScene({ meshes: [cubeMesh()], occurrences: [
    { name: "Child", parent: 1, matrix: IDENTITY, mesh: 0 },
    { name: "Parent", parent: null, matrix: IDENTITY, mesh: null },
  ] });
  const missingMesh = buildScene({ meshes: [cubeMesh()], occurrences: [{ name: "Cube", parent: null, matrix: IDENTITY, mesh: 1 }] });
  for (const scene of [forward, missingMesh]) {
    await assert.rejects(async () => readScene(folderWith(scene)), (error: unknown) => error instanceof Error && "code" in error && typeof error.code === "string" && error.code.length > 0);
  }
});

test("an occurrence matrix that is not finite is refused", async () => {
  const scene = cubeScene();
  const matrix: (number | null)[] = [...IDENTITY];
  matrix[3] = null; // JSON has no NaN: a damaged writer leaves null
  scene.json.occurrences[0]!.matrix = matrix as number[];
  const { readScene } = await load();
  await assert.rejects(async () => readScene(folderWith(scene)));
});

test("a matrix with determinant 0 gives the hold singular-transform naming that occurrence; the others are unaffected", async () => {
  const { readScene } = await load();
  const scene = buildScene({ meshes: [cubeMesh()], occurrences: [
    { name: "Garden wall", parent: null, matrix: IDENTITY, mesh: 0 },
    { name: "Broken stair", parent: null, matrix: new Array(16).fill(0), mesh: 0 },
  ] });
  const { scene: read, findings } = await readScene(folderWith(scene));
  assert.deepEqual(read.occurrences.map((o) => o.name), ["Garden wall", "Broken stair"]);
  assert.deepEqual(read.occurrences[0]!.matrix, IDENTITY);
  const holds = findings.filter((f) => f.code === "singular-transform");
  assert.equal(holds.length, 1, JSON.stringify(findings));
  assert.equal(holds[0]!.severity, "hold");
  assert.match(holds[0]!.message, /Broken stair/);
  assert.doesNotMatch(holds[0]!.message, /Garden wall/);
});

test("determinant just above 1e-12 is not singular; just below it is", async () => {
  const { readScene } = await load();
  // A uniform scale s has determinant s³ (times 1 for the last row).
  const scaled = (det: number) => {
    const s = Math.cbrt(det);
    return buildScene({ meshes: [cubeMesh()], occurrences: [{ name: "Tiny", parent: null, matrix: [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, 0, 0, 0, 1], mesh: 0 }] });
  };
  const above = await readScene(folderWith(scaled(1e-11)));
  assert.deepEqual(above.findings.filter((f) => f.code === "singular-transform"), []);
  const below = await readScene(folderWith(scaled(1e-13)));
  assert.equal(below.findings.filter((f) => f.code === "singular-transform").length, 1);
});
