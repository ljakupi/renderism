// Issue #150: SceneWriter, which every reader uses to write scene.json and scene.bin, writes what
// readScene accepts and reads back exactly.
import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { cubeScene, IDENTITY, NO_MATERIAL, temporaryFolder } from "./support/scene-files.ts";

const load = () => import("../src/index.ts");
const folders: string[] = [];
after(() => { for (const folder of folders) rmSync(folder, { recursive: true, force: true }); });

/** The bytes of one buffer of a mesh, as scene.bin holds them. */
function bytesOf(folder: string, range: { offset: number; length: number }) {
  const bin = readFileSync(join(folder, "scene.bin"));
  return new Uint8Array(bin.subarray(range.offset, range.offset + range.length));
}
const asBytes = (values: Float32Array | Uint32Array | Uint8Array) => new Uint8Array(values.buffer, values.byteOffset, values.byteLength);

test("SceneWriter writes meshes, one with normals, that readScene reads back as written, with no finding", async () => {
  const { SceneWriter, readScene } = await load();
  const { json } = cubeScene();
  const { version: _v, materials, meshes: _m, occurrences: _o, views, ...header } = json;
  const writer = new SceneWriter(header);
  const material = writer.addMaterial(materials[0]!);

  // One triangle: its side buffer is 1 byte long, so the next mesh's buffers have to be aligned again.
  const triangle = {
    id: "triangle", name: "Roof light",
    positions: new Float32Array([0, 0, 3, 1, 0, 3, 0, 1, 3]),
    uvs: new Float32Array([0, 0, 1, 0, 0, 1]),
    indices: new Uint32Array([0, 1, 2]),
    material: new Uint32Array([material]),
    side: new Uint8Array([1]),
    sourceFace: new Uint32Array([41]),
  };
  const quad = {
    id: "quad", name: "Terrace",
    positions: new Float32Array([0, 0, 0, 4, 0, 0, 4, 3, 0, 0, 3, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    uvs: new Float32Array([0, 0, 4, 0, 4, 3, 0, 3]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
    material: new Uint32Array([material, NO_MATERIAL]),
    side: new Uint8Array([0, 1]),
    sourceFace: new Uint32Array([7, 7]),
  };
  const first = writer.addMesh(triangle);
  const second = writer.addMesh(quad);
  writer.addOccurrence({ id: "o-0", sourcePath: "/Roof light", name: "Roof light", parent: null, matrix: IDENTITY, mesh: first, layer: null, hidden: false });
  writer.addOccurrence({ id: "o-1", sourcePath: "/Terrace", name: "Terrace", parent: null, matrix: IDENTITY, mesh: second, layer: null, hidden: false });
  writer.addView(views[0]!);

  const folder = temporaryFolder();
  folders.push(folder);
  await writer.write(folder);
  const { scene, findings } = await readScene(folder);
  assert.deepEqual(findings, []);
  assert.deepEqual(scene.meshes.map((m) => [m.name, m.vertices, m.triangles, "normals" in m.buffers && m.buffers.normals !== undefined]), [
    ["Roof light", 3, 1, false],
    ["Terrace", 4, 2, true],
  ]);
  for (const [mesh, data] of [[scene.meshes[0]!, triangle], [scene.meshes[1]!, quad]] as const) {
    for (const name of ["positions", "uvs", "indices", "material", "side", "sourceFace"] as const) {
      assert.deepEqual(bytesOf(folder, mesh.buffers[name]), asBytes(data[name]), `${mesh.name}: ${name}`);
    }
  }
  assert.deepEqual(bytesOf(folder, scene.meshes[1]!.buffers.normals!), asBytes(quad.normals));
  assert.deepEqual(scene.occurrences.map((o) => o.mesh), [first, second]);
  assert.deepEqual(scene.views.map((v) => v.name), ["Street"]);
});
