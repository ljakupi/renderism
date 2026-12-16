// Issue #32: adding a SketchUp file in the app imports it into the project's 3D scene on its own, beside
// the reading of its materials. The import itself, and its contract, are in packages/blender/test/skp-import.test.ts.
// Here its job ("blender.import") first runs on a machine without Blender, and is then replaced by one that waits.
import "./support/route-loader.ts";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "renderism-skp-import-"));
process.env.RENDERISM_DATA_DIR = dir;
process.env.BLENDER_BIN = join(dir, "no-blender");
const core = await import("@renderism/core");
const { POST } = await import("../app/api/projects/[id]/inputs/route.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const GARDEN_ROOM = new URL("../../../packages/blender/test/fixtures/garden-room.skp", import.meta.url);
const importsOf = (projectId: string) => core.listJobsOfType(projectId, "blender.import");

async function upload(projectId: string, ...names: string[]) {
  const form = new FormData();
  for (const name of names) form.append("file", new File([new Uint8Array(readFileSync(GARDEN_ROOM))], name));
  const response = await POST(new Request("http://localhost:3100/api/x", { method: "POST", body: form }), { params: Promise.resolve({ id: projectId }) });
  assert.equal(response.status, 201);
  return ((await response.json()) as { inputs: { relPath: string }[] }).inputs;
}

test("on a machine without Blender the file is added and its materials are read all the same; only the import fails", async () => {
  const { id } = core.createProject({ title: "No Blender" });
  await upload(id, "house.skp");
  const [job] = importsOf(id);
  assert.ok(job, "the import is started");
  assert.equal((await core.waitForJob(job.id)).status, "failed");
  const [materials] = core.listJobsOfType(id, "skp.materials");
  assert.equal((await core.waitForJob(materials!.id)).status, "succeeded");
  assert.deepEqual(core.listArtifacts(id).map((artifact) => artifact.kind), ["materials"]);
  assert.equal(core.listInputs(id).length, 1);
});

test("adding a SketchUp file starts its import, and the answer to the upload does not wait for it; other files start none", async () => {
  let end = () => {};
  core.registerJobHandler("blender.import", () => new Promise<void>((done) => (end = done)));
  const { id } = core.createProject({ title: "Garden room" });
  const inputs = await upload(id, "house.skp", "house.ifc");
  const jobs = importsOf(id);
  assert.deepEqual(jobs.map((job) => job.payload), [{ source: inputs[0]!.relPath, label: "house.skp" }]);
  assert.equal(jobs[0]!.finishedAt, null);
  while (core.getJob(jobs[0]!.id)!.status === "queued") await new Promise((done) => setTimeout(done, 5));
  end();
  assert.equal((await core.waitForJob(jobs[0]!.id)).status, "succeeded");
});
