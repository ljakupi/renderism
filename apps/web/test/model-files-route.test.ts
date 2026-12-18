// Issue #31: where the panel in Model gets what is in the project's SketchUp files.
//
//   GET /api/projects/<id>/model-files -> 200 { files: ModelFile[] }     as modelFiles(projectId) of @renderism/blender
//                                         404 { error } for a project that is not there
import "./support/route-loader.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { smallSkp } from "../../../packages/skp/test/support/skp-files.ts";
import { houseWithScene } from "../../../packages/skp/test/support/skp-writer.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-model-files-route-"));
process.env.RENDERISM_DATA_DIR = dir;
process.env.BLENDER_BIN = join(dir, "no-blender");
const core = await import("@renderism/core");
const inputs = await import("../app/api/projects/[id]/inputs/route.ts");
const { GET } = await import("../app/api/projects/[id]/model-files/route.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const get = async (id: string) => {
  const response = await GET(new Request("http://localhost:3100/api/x"), ctx(id));
  return { status: response.status, text: await response.text() };
};
async function upload(id: string, name: string, bytes: Uint8Array) {
  const form = new FormData();
  form.append("file", new File([new Uint8Array(bytes)], name));
  assert.equal((await inputs.POST(new Request("http://localhost:3100/api/x", { method: "POST", body: form }), ctx(id))).status, 201);
  for (const job of core.listJobs(id)) await core.waitForJob(job.id);
}

test("the route gives each SketchUp file of the project with what was read from it, or why it was not", async () => {
  const { id } = core.createProject({ title: "Two files" });
  const other = core.createProject({ title: "Another" }).id;
  await upload(other, "elsewhere.skp", smallSkp());
  await upload(id, "house.skp", houseWithScene("Street"));
  await upload(id, "notes.skp", Buffer.from("Notes about the house."));
  const { status, text } = await get(id);
  assert.equal(status, 200);
  const { files } = JSON.parse(text);
  const reasonOf = (type: string, source: string) => core.listJobsOfType(id, type).find((job) => (job.payload as { source: string }).source === source)!.reason;
  assert.deepEqual(files.map((file: any) => [file.filename, file.surfaces.status]), [["house.skp", "read"], ["notes.skp", "failed"]]);
  assert.ok(!["failed", "reading"].includes(files[0].geometry.status), `house.skp was imported: ${JSON.stringify(files[0].geometry)}`);
  assert.deepEqual(files[1].geometry, { status: "failed", reason: reasonOf("scene.import", files[1].source) });
  assert.deepEqual(files[0].surfaces.materials.map((material: any) => material.name), ["Oak"]);
  assert.equal(files[1].surfaces.reason, reasonOf("skp.materials", files[1].source));
  assert.ok(!text.includes(dir), "no folder of this machine is told");
});

test("a project without a SketchUp file has an empty list", async () => {
  const { id } = core.createProject({ title: "Empty" });
  assert.deepEqual(await get(id), { status: 200, text: JSON.stringify({ files: [] }) });
});

test("a project that is not there answers 404 with a message", async () => {
  for (const id of ["00000000-0000-4000-8000-000000000000", "../secrets"]) {
    const { status, text } = await get(id);
    assert.equal(status, 404, id);
    assert.ok(JSON.parse(text).error, id);
  }
});
