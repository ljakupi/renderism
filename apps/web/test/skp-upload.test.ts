// Issue #30 (S2 · Materials from the file): adding a SketchUp file in the app reads its materials. The
// upload route starts the job "skp.materials" (packages/skp/test/materials-job.test.ts has its contract);
// the answer to the upload does not depend on how that goes.
import "./support/route-loader.ts";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { smallSkp } from "../../../packages/skp/test/support/skp-files.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-skp-upload-"));
process.env.RENDERISM_DATA_DIR = dir;
// Blender is not there at all.
process.env.BLENDER_BIN = join(dir, "no-blender");
const core = await import("@renderism/core");
const { POST } = await import("../app/api/projects/[id]/inputs/route.ts");
const files = await import("../app/api/projects/[id]/files/[...path]/route.ts");
// The import into the scene contract (issue #152) starts with the upload too; scene-upload.test.ts is about it.
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const FIXTURE = new URL("../../../evals/fixtures/modern-house/modern-house-furnished.skp", import.meta.url);
const FIVE_SECONDS = 5_000;

async function upload(projectId: string, ...added: [string, Uint8Array<ArrayBuffer>][]) {
  const form = new FormData();
  for (const [name, bytes] of added) form.append("file", new File([bytes], name));
  const response = await POST(new Request("http://localhost:3100/api/x", { method: "POST", body: form }), { params: Promise.resolve({ id: projectId }) });
  return { status: response.status, body: (await response.json()) as { inputs: { id: string; relPath: string }[] } };
}
/** Look until `found` gives something or the time is up. */
async function within<T>(ms: number, found: () => T | undefined): Promise<T | undefined> {
  const deadline = performance.now() + ms;
  for (;;) {
    const value = found();
    if (value !== undefined || performance.now() > deadline) return value;
    await new Promise((done) => setTimeout(done, 20));
  }
}

test("uploading the fixture registers its material list within five seconds, without Blender, also while a scene job is running", async () => {
  const { id } = core.createProject({ title: "Modern house" });
  // A scene job that does not end: the materials do not wait for it.
  let end = () => {};
  core.registerJobHandler("blender.exec", () => new Promise<void>((done) => (end = done)));
  const scene = core.enqueueJob({ projectId: id, type: "blender.exec" });

  const bytes = new Uint8Array(readFileSync(FIXTURE));
  const started = performance.now();
  const { status, body } = await upload(id, ["modern-house-furnished.skp", bytes]);
  assert.equal(status, 201);
  const artifact = await within(FIVE_SECONDS - (performance.now() - started), () => core.listArtifactsOfKind(id, "materials")[0]);
  end();
  await core.waitForJob(scene.id);

  assert.ok(artifact, `no material list after five seconds; jobs: ${core.listJobs(id).map((job) => `${job.type} ${job.status} ${job.error ?? ""}`).join(", ")}`);
  assert.equal(artifact.meta.source, body.inputs[0]!.relPath);
  assert.equal(core.listJobsOfType(id, "skp.materials").length, 1);

  // The list and the images in it can be fetched by the page.
  const get = (relPath: string) => files.GET(new Request("http://localhost:3100/"), { params: Promise.resolve({ id, path: relPath.split("/") }) });
  const list = (await (await get(artifact.relPath)).json()) as { materials: { name: string; texture: { file: string } | null }[] };
  assert.equal(list.materials.length, 27);
  const image = await get(list.materials.find((material) => material.name === "Cladding Stucco White")!.texture!.file);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get("content-type"), "image/jpeg");
  assert.equal((await image.arrayBuffer()).byteLength, 11_522);
});

test("a file that only has the name of a SketchUp file is added, and its job says why it could not be read", async () => {
  const { id } = core.createProject({ title: "Notes" });
  const { status, body } = await upload(id, ["notes.skp", new TextEncoder().encode("Notes about the house.")]);
  assert.equal(status, 201);
  assert.deepEqual(core.listInputs(id).map((input) => input.id), [body.inputs[0]!.id]);
  const failed = await within(FIVE_SECONDS, () => core.listJobsOfType(id, "skp.materials").find((job) => job.status === "failed"));
  assert.ok(failed, "the job failed");
  assert.match(failed.reason ?? "", /SketchUp/);
  assert.deepEqual(core.listArtifacts(id), []);
});

test("regression guard: other files start no job when they are added", async () => {
  const { id } = core.createProject({ title: "Views" });
  // A model file no reader takes (.ifc) is refused at the upload since #152 (scene-upload.test.ts).
  const { status } = await upload(id, ["plan.pdf", new TextEncoder().encode("%PDF-1.7")], ["notes.txt", new TextEncoder().encode("x")]);
  assert.equal(status, 201);
  assert.deepEqual(core.listJobs(id), []);
});

test("a project deleted while its SketchUp file is read leaves no folder and no artifact, and the file added to another project next is read", async () => {
  const unhandled: unknown[] = [];
  const collect = (reason: unknown) => void unhandled.push(reason);
  process.on("unhandledRejection", collect);
  const projectRoute = await import("../app/api/projects/[id]/route.ts");
  const [gone, other] = [core.createProject({ title: "Gone" }).id, core.createProject({ title: "Other" }).id];
  await upload(gone, ["modern-house-furnished.skp", new Uint8Array(readFileSync(FIXTURE))]);
  const reading = await within(FIVE_SECONDS, () => core.listJobsOfType(gone, "skp.materials").find((job) => job.status === "running"));
  assert.ok(reading, "the file is being read");
  const deleted = await projectRoute.DELETE(new Request("http://localhost:3100/api/x", { method: "DELETE" }), { params: Promise.resolve({ id: gone }) });
  assert.equal(deleted.status, 200);

  assert.equal((await upload(other, ["small.skp", new Uint8Array(smallSkp())])).status, 201);
  const list = await within(FIVE_SECONDS, () => core.listArtifactsOfKind(other, "materials")[0]);
  process.off("unhandledRejection", collect);
  assert.ok(list, `the next file is not read: its job is ${core.listJobs(other)[0]?.status}`);
  assert.deepEqual(core.listArtifacts(gone), []);
  assert.equal(existsSync(core.projectDir(gone)), false, "the deleted project's folder is not back");
  assert.deepEqual(unhandled, []);
});
