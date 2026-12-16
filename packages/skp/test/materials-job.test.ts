// Issue #30 (S2 · Materials from the file): the job that reads an added SketchUp file into its project.
//
//   registerSkpJobs()                 registers the job type "skp.materials"; safe to call more than once
//   startSkpMaterials(input)          queues it for an added .skp file and returns the Job; null for any other file
//
// When it succeeds the project has one more artifact, of the kind "materials", with this job's id and
// `meta.source` = the model file's relPath. Its relPath is a JSON file with what extractSkp returned
// (see materials.test.ts), in which every file is named by its path inside the project, so the app can
// serve it. Everything is in a project subfolder of its own (PROJECT_SUBDIRS).
// When it fails the job has the plain reason, and there is no artifact.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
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
