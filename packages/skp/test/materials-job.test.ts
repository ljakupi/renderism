// Issue #30 (S2 · Materials from the file): the job that reads an added SketchUp file into its project.
//
//   registerSkpJobs()                 registers the job type "skp.materials"; safe to call more than once
//   startSkpMaterials(input)          queues it for an added .skp file and returns the Job; null for any other file
//
// When it succeeds the project has one more artifact, of the kind "materials", with this job's id and
// `meta.source` = the model file's relPath. Its relPath is a JSON file with what extractSkp returned
// (see materials.test.ts), in which every file is named by its path inside the project, so the app can
// serve it. Everything is in a project subfolder of its own (PROJECT_SUBDIRS).
// When it fails the job has the plain reason, and there is no artifact. A reading that failed or was
// stopped (cancelJob) leaves nothing of what it extracted in the project. A project that is deleted
// during the reading stays deleted: no folder, no artifact, and the next project's file is read.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { DAMAGED, filesUnder, FIXTURE, materialEntry, NOT_SKETCHUP, skpFile, smallSkp } from "./support/skp-files.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-skp-job-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("@renderism/core");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const SUBDIRS_BEFORE = ["inputs", "scene", "previews", "passes", "renders", "panoramas", "videos", "tour", "logs"];
const project = () => core.createProject({ title: "Materials" }).id;
const add = (projectId: string, bytes: Uint8Array, filename = "house.skp") => core.saveInput(projectId, { filename, mime: "", bytes });

async function run(input: ReturnType<typeof add>) {
  const { registerSkpJobs, startSkpMaterials } = await import("../src/index.ts");
  registerSkpJobs();
  const job = startSkpMaterials(input);
  assert.ok(job, "a job is started");
  return core.waitForJob(job.id);
}
const lists = (projectId: string) => core.listArtifactsOfKind(projectId, "materials");

type Stored = { version: string; thumbnail: string | null; materials: { name: string; texture: { file: string } | null }[]; tags: { name: string }[] };
const storedList = (projectId: string, relPath: string) => JSON.parse(readFileSync(core.resolveInProject(projectId, relPath), "utf8")) as Stored;

test("the job extracts the thumbnail and the textures into the project folder and registers the material list as an artifact", async () => {
  const id = project();
  const input = add(id, readFileSync(FIXTURE), "modern-house-furnished.skp");
  const job = await run(input);
  assert.equal(job.status, "succeeded", job.error ?? "");
  assert.equal(job.type, "skp.materials");

  const [artifact, ...more] = lists(id);
  assert.ok(artifact);
  assert.equal(more.length, 0);
  assert.equal(artifact.jobId, job.id);
  assert.equal(artifact.meta.source, input.relPath);

  const list = storedList(id, artifact.relPath);
  assert.deepEqual([list.version, list.materials.length, list.tags.length], ["26.2.0", 27, 4]);
  const files = [list.thumbnail!, ...list.materials.flatMap((material) => (material.texture ? [material.texture.file] : []))];
  assert.equal(files.length, 17);
  const folder = artifact.relPath.split("/")[0]!;
  assert.ok((core.PROJECT_SUBDIRS as readonly string[]).includes(folder) && !SUBDIRS_BEFORE.includes(folder), `${folder} is a project subfolder of its own`);
  for (const file of files) {
    assert.equal(file.split("/")[0], folder, file);
    assert.ok(readFileSync(core.resolveInProject(id, file)).length > 1000, file);
  }
});

test("two SketchUp files in one project each keep their own list and images", async () => {
  const id = project();
  const withTexture = (name: string) => skpFile([
    materialEntry("wall", { name, texture: { path: "./wall.jpg", xScale: 10, yScale: 10 } }),
    { name: "materials/wall/wall.jpg", data: `image of ${name}` },
  ]);
  const inputs = [add(id, withTexture("Plaster")), add(id, withTexture("Brick"))];
  for (const input of inputs) assert.equal((await run(input)).status, "succeeded");
  for (const [i, name] of ["Plaster", "Brick"].entries()) {
    const artifact = lists(id).find((candidate) => candidate.meta.source === inputs[i]!.relPath);
    assert.ok(artifact, name);
    const [material] = storedList(id, artifact.relPath).materials;
    assert.equal(material!.name, name);
    assert.equal(readFileSync(core.resolveInProject(id, material!.texture!.file), "utf8"), `image of ${name}`);
  }
});

for (const [what, bytes, says] of [
  ["a text file renamed to .skp", () => Buffer.from("Notes about the house."), NOT_SKETCHUP],
  ["a truncated copy of the fixture", () => readFileSync(FIXTURE).subarray(0, 2_000_000), DAMAGED],
  ["an archive with an entry named ../x", () => smallSkp({ name: "../x", data: "outside" }), /./],
] as const) {
  test(`${what}: the job fails with its plain reason, registers nothing and writes nothing outside the project folder`, async () => {
    const id = project();
    const input = add(id, bytes());
    const outside = () => {
      const files = filesUnder(dir, core.projectDir(id));
      return [...files.keys()].filter((name) => !/\.(db|sqlite)(-\w+)?$/.test(name)).sort();
    };
    const before = outside();
    const job = await run(input);
    assert.equal(job.status, "failed");
    assert.ok(job.reason);
    assert.match(job.reason, says);
    assert.notEqual(job.reason, core.GENERAL_REASON);
    assert.deepEqual(core.listArtifacts(id), []);
    assert.deepEqual(outside(), before);
    assert.deepEqual(core.listInputs(id).map((kept) => kept.id), [input.id], "the file itself stays in the project");
  });
}

test("only a SketchUp file is read, whatever the case of its extension: any other file starts no job", async () => {
  const { registerSkpJobs, startSkpMaterials } = await import("../src/index.ts");
  registerSkpJobs();
  const id = project();
  for (const filename of ["house.ifc", "street.jpg", "house.skp.txt"]) assert.equal(startSkpMaterials(add(id, smallSkp(), filename)), null, filename);
  assert.deepEqual(core.listJobs(id), []);
  assert.equal((await run(add(id, smallSkp(), "HOUSE.SKP"))).status, "succeeded");
});

/** Every file and folder in the project. */
const contentsOf = (projectId: string) => readdirSync(core.projectDir(projectId), { recursive: true, encoding: "utf8" }).sort();
/** A model with `count` textures, the last of them as given. */
const textured = (count: number, last: { checksum?: number } = {}) =>
  skpFile(Array.from({ length: count }, (_, i) => [
    materialEntry(`m${i}`, { name: `M${i}`, texture: { path: "./wall.jpg", xScale: 10, yScale: 10 } }),
    { name: `materials/m${i}/wall.jpg`, data: `image ${i}`, ...(i === count - 1 ? last : {}) },
  ]).flat());

test("a file that was removed from the project before the job ran: the job fails with a plain reason and registers nothing", async () => {
  const { registerSkpJobs, startSkpMaterials } = await import("../src/index.ts");
  registerSkpJobs();
  const id = project();
  const before = contentsOf(id);
  const input = add(id, smallSkp());
  const queued = startSkpMaterials(input);
  assert.equal(queued?.status, "queued");
  core.deleteInput(input.id);
  const job = await core.waitForJob(queued!.id);
  assert.equal(job.status, "failed");
  assert.match(job.reason ?? "", /^[A-Z].{14,}[.!]$/s, "the reason is a sentence");
  assert.notEqual(job.reason, core.GENERAL_REASON);
  assert.doesNotMatch(job.reason ?? "", /ENOENT|inputs\/|\.skp\b/, "in plain words");
  assert.doesNotMatch(job.reason ?? "", DAMAGED, "the file was not damaged");
  assert.deepEqual(core.listArtifacts(id), []);
  assert.deepEqual(contentsOf(id), before);
});

test("a reading that fails after images were extracted leaves none of them in the project", async () => {
  const id = project();
  const input = add(id, textured(5, { checksum: 1 }));
  const before = contentsOf(id);
  assert.equal((await run(input)).status, "failed");
  assert.deepEqual(contentsOf(id), before);
});

test("a reading that is stopped while it extracts images leaves none of them in the project, and registers nothing", async () => {
  const { registerSkpJobs, startSkpMaterials } = await import("../src/index.ts");
  registerSkpJobs();
  const id = project();
  const input = add(id, textured(150));
  const before = contentsOf(id);
  const queued = startSkpMaterials(input)!;
  const images = () => contentsOf(id).filter((name) => !before.includes(name) && name.endsWith(".jpg")).length;
  while (images() === 0 && core.getJob(queued.id)!.finishedAt === null) await new Promise((done) => setTimeout(done, 1));
  assert.ok(images() > 0, "it was extracting when it was stopped");
  core.cancelJob(queued.id);
  assert.equal((await core.waitForJob(queued.id)).status, "canceled");
  assert.deepEqual(contentsOf(id), before);
  assert.deepEqual(core.listArtifacts(id), []);
});

test("a project deleted while images are extracted stays deleted, and another project's file is read next", async () => {
  const { registerSkpJobs, startSkpMaterials } = await import("../src/index.ts");
  registerSkpJobs();
  const [gone, other] = [project(), project()];
  const before = contentsOf(gone);
  const queued = startSkpMaterials(add(gone, textured(150)))!;
  const extracting = () => contentsOf(gone).some((name) => name.endsWith(".jpg") && !before.includes(name));
  while (!extracting() && core.getJob(queued.id)!.finishedAt === null) await new Promise((done) => setTimeout(done, 1));
  assert.equal(core.getJob(queued.id)!.status, "running", "it was extracting when the project was deleted");
  await core.deleteProject(gone);

  const next = startSkpMaterials(add(other, smallSkp()))!;
  const status = await Promise.race([core.waitForJob(next.id).then((job) => job.status), new Promise((done) => setTimeout(() => done("still waiting"), 10_000))]);
  assert.equal(status, "succeeded");
  assert.deepEqual(core.listArtifacts(gone), []);
  assert.equal(existsSync(core.projectDir(gone)), false, "its folder is not back");
});
