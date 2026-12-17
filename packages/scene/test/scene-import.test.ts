// Issue #150: the job scene.import. It hashes the file, picks the reader by the file's content, has it
// write into a private attempt folder, checks the result with readScene and publishes it as
// scenes/<revision>/ with one artifact of kind scene_revision. Mock readers stand in for SketchUp
// (metres, Z up) and FBX (centimetres, Y up); what each does is written into the file it is given.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { after, test } from "node:test";
import { BROKEN, fbxFile, gate, IDENTITY, INTERNAL_WORDS, mockAdapter, PNG_MAGIC, positionBounds, skpFile, temporaryData, type MockAdapter } from "./support/scene-files.ts";

const { remove } = temporaryData();
const core = await import("@renderism/core");
after(() => { core.closeDb(); remove(); });
const load = () => import("../src/index.ts");

let ready: Promise<{ scene: Awaited<ReturnType<typeof load>>; skp: MockAdapter; fbx: MockAdapter }> | undefined;
const setup = () => (ready ??= (async () => {
  const scene = await load();
  scene.registerSceneJobs();
  const skp = mockAdapter({ kind: "sketchup", sceneRevision: scene.sceneRevision });
  const fbx = mockAdapter({ kind: "archicad", sceneRevision: scene.sceneRevision });
  scene.registerSceneAdapter(skp);
  scene.registerSceneAdapter(fbx);
  return { scene, skp, fbx };
})());

const project = () => core.createProject({ title: "Scene" }).id;
const add = (projectId: string, bytes: Uint8Array, filename: string) => core.saveInput(projectId, { filename, mime: "", bytes });
async function start(input: ReturnType<typeof add>) {
  const { scene } = await setup();
  const job = scene.startSceneImport(input);
  assert.ok(job, `a job is started for ${input.filename}`);
  return job;
}
const run = async (input: ReturnType<typeof add>) => core.waitForJob((await start(input)).id);
const revisions = (projectId: string) => core.listArtifactsOfKind(projectId, "scene_revision");
/** What is in the project's scenes/ folder. */
const scenesFolder = (projectId: string) => {
  const dir = core.resolveInProject(projectId, "scenes");
  return existsSync(dir) ? readdirSync(dir).sort() : [];
};
function assertPlainReason(reason: string | null | undefined) {
  assert.match(reason ?? "", /^[A-Z].{14,}[.!]$/s, `the reason is a sentence: ${reason}`);
  assert.notEqual(reason, core.GENERAL_REASON);
  assert.doesNotMatch(reason ?? "", INTERNAL_WORDS, "in plain words");
}
function assertNothingPublished(projectId: string) {
  assert.deepEqual(scenesFolder(projectId), [], "nothing under scenes/");
  assert.deepEqual(revisions(projectId), [], "no scene_revision artifact");
}

test("scenes is one of the folders of a project", () => {
  assert.ok((core.PROJECT_SUBDIRS as readonly string[]).includes("scenes"));
});

test("an added SketchUp or FBX file starts one scene.import job with its path and name; a file no reader takes starts none", async () => {
  const { scene } = await setup();
  const id = project();
  for (const [filename, bytes] of [["street.jpg", PNG_MAGIC], ["house.obj", Buffer.from("v 0 0 0\n")], ["house.dae", Buffer.from("<COLLADA/>")], ["house.ifc", Buffer.from("ISO-10303-21;")], ["house.pln", Buffer.from([1, 2, 3])]] as const) {
    assert.equal(scene.startSceneImport(add(id, new Uint8Array(bytes), filename)), null, filename);
  }
  assert.deepEqual(core.listJobs(id), []);
  const input = add(id, skpFile({ do: "cube", tag: "start" }), "HOUSE.SKP");
  const job = await start(input);
  assert.deepEqual([job.type, job.payload], ["scene.import", { source: input.relPath, label: "HOUSE.SKP" }]);
  assert.equal((await core.waitForJob(job.id)).status, "succeeded");
});

test("two mock readers write the same 1 m cube, one in metres with Z up and one from centimetres with Y up: both published with bounds [0,0,0]–[1,1,1] and their own source units", async () => {
  const { scene } = await setup();
  const id = project();
  const results = [];
  for (const [bytes, filename] of [[skpFile({ do: "cube", tag: "units" }), "house.skp"], [fbxFile({ do: "cube", tag: "units" }), "house.fbx"]] as const) {
    const job = await run(add(id, bytes, filename));
    assert.equal(job.status, "succeeded", `${filename}: ${job.error}`);
    const revision = (job.result as { sceneRevision: string }).sceneRevision;
    const folder = core.resolveInProject(id, `scenes/${revision}`);
    const published = await scene.publishedScene(id, revision);
    assert.ok(published, `${filename} is published`);
    const [min, max] = positionBounds(folder);
    for (let axis = 0; axis < 3; axis++) {
      assert.ok(Math.abs(min[axis]!) <= 1e-6 && Math.abs(max[axis]! - 1) <= 1e-6, `${filename} bounds ${min} – ${max}`);
    }
    results.push(published.scene.units);
  }
  assert.deepEqual(results.map((u: any) => [u.metresPerUnit, u.upAxis, u.sourceUnit, u.sourceUpAxis]), [[1, "z", "m", "z"], [1, "z", "cm", "y"]]);
  assert.equal(revisions(id).length, 2);
});

test("importing the same bytes twice gives the same scene revision, one folder and one scene_revision artifact; extract is called once", async () => {
  const { skp, scene } = await setup();
  const id = project();
  const bytes = skpFile({ do: "cube", tag: "twice" });
  const callsBefore = skp.calls.length;
  // Both queued at once: one lane, so the second finds what the first published.
  const first = await start(add(id, bytes, "house.skp"));
  const second = await start(add(id, bytes, "house copy.skp"));
  const [a, b] = [await core.waitForJob(first.id), await core.waitForJob(second.id)];
  assert.equal(a.status, "succeeded", a.error ?? "");
  assert.equal(b.status, "succeeded", b.error ?? "");
  const revision = (a.result as { sceneRevision: string }).sceneRevision;
  assert.match(revision, /^[0-9a-f]{16}$/);
  assert.equal((b.result as { sceneRevision: string }).sceneRevision, revision);
  assert.equal(skp.calls.length - callsBefore, 1, "extract is called once");
  assert.deepEqual(scenesFolder(id), [revision]);
  const artifacts = revisions(id);
  assert.equal(artifacts.length, 1);
  const fileSha256 = (await import("node:crypto")).createHash("sha256").update(bytes).digest("hex");
  assert.equal(revision, scene.sceneRevision({ fileSha256, adapterId: skp.id, adapterVersion: skp.version, settings: skp.settings }));
  assert.deepEqual(artifacts[0]!.meta, { source: (first.payload as { source: string }).source, sceneRevision: revision, adapter: skp.id, adapterVersion: skp.version });
  assert.equal(existsSync(core.resolveInProject(id, `scenes/${revision}/scene.json`)), true);
  assert.equal(existsSync(core.resolveInProject(id, `scenes/${revision}/scene.bin`)), true);
});

test("the same bytes with a different adapter version give a different scene revision, published beside the first", async () => {
  const { scene, skp } = await setup();
  const id = project();
  const bytes = skpFile({ do: "cube", tag: "versions" });
  const first = await run(add(id, bytes, "house.skp"));
  assert.equal(first.status, "succeeded", first.error ?? "");
  const newer = mockAdapter({ kind: "sketchup", sceneRevision: scene.sceneRevision, version: "1.1.0" });
  scene.registerSceneAdapter(newer); // same id: it takes the place of the first
  try {
    const second = await run(add(id, bytes, "house.skp"));
    assert.equal(second.status, "succeeded", second.error ?? "");
    const [a, b] = [first, second].map((job) => (job.result as { sceneRevision: string }).sceneRevision);
    assert.notEqual(b, a);
    assert.equal(newer.calls.length, 1);
    assert.deepEqual(scenesFolder(id), [a, b].sort());
    assert.deepEqual(revisions(id).map((artifact) => artifact.meta.adapterVersion).sort(), ["1.0.0", "1.1.0"]);
  } finally {
    scene.registerSceneAdapter(skp);
  }
});

test("a reader output that readScene refuses is not published: for each of the six broken scenes the job fails and nothing is left", async () => {
  await setup();
  for (const how of Object.keys(BROKEN)) {
    const id = project();
    const job = await run(add(id, skpFile({ do: "broken", how }), "house.skp"));
    assert.equal(job.status, "failed", how);
    assert.match(job.error ?? "", /buffer-invalid/, how);
    assertPlainReason(job.reason);
    assertNothingPublished(id);
  }
});

test("an occurrence matrix with determinant 0 is published with the hold singular-transform naming that occurrence; the other occurrences are unaffected", async () => {
  const { scene } = await setup();
  const id = project();
  const job = await run(add(id, skpFile({ do: "singular" }), "house.skp"));
  assert.equal(job.status, "succeeded", job.error ?? "");
  const revision = (job.result as { sceneRevision: string }).sceneRevision;
  assert.equal(revisions(id).length, 1);
  const published = await scene.publishedScene(id, revision);
  assert.ok(published);
  assert.deepEqual(published.scene.occurrences.map((o: any) => o.name), ["Garden wall", "Broken stair", "Chimney"]);
  assert.deepEqual(published.scene.occurrences[0]!.matrix, IDENTITY);
  assert.deepEqual(published.scene.occurrences[2]!.matrix, [1, 0, 0, 2, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const holds = published.findings.filter((f: any) => f.severity === "hold");
  assert.equal(holds.length, 1, JSON.stringify(published.findings));
  assert.equal(holds[0]!.code, "singular-transform");
  assert.match(holds[0]!.message, /Broken stair/);
  assert.doesNotMatch(holds[0]!.message, /Garden wall|Chimney/);
});

test("publishedScene is null for a revision that was not published", async () => {
  const { scene } = await setup();
  assert.equal(await scene.publishedScene(project(), "0123456789abcdef"), null);
});

test("an FBX file named .skp is refused with format-mismatch naming FBX, and no reader's extract is called", async () => {
  const { skp, fbx } = await setup();
  const id = project();
  const before = [skp.calls.length, fbx.calls.length];
  const job = await run(add(id, fbxFile(), "house.skp"));
  assert.equal(job.status, "failed");
  assert.match(job.error ?? "", /format-mismatch/);
  assertPlainReason(job.reason);
  assert.match(job.reason ?? "", /FBX/);
  assert.deepEqual([skp.calls.length, fbx.calls.length], before);
  assertNothingPublished(id);
});

test("a PNG named .fbx is refused with format-mismatch in plain words, and no reader's extract is called", async () => {
  const { skp, fbx } = await setup();
  const id = project();
  const before = [skp.calls.length, fbx.calls.length];
  const job = await run(add(id, new Uint8Array(PNG_MAGIC), "house.fbx"));
  assert.equal(job.status, "failed");
  assert.match(job.error ?? "", /format-mismatch/);
  assertPlainReason(job.reason);
  assert.deepEqual([skp.calls.length, fbx.calls.length], before);
  assertNothingPublished(id);
});

test("an extract that throws halfway leaves no folder under scenes/ but published revisions, no .attempt-* folder and no artifact", async () => {
  await setup();
  const id = project();
  const published = await run(add(id, skpFile({ do: "cube", tag: "before-throw" }), "house.skp"));
  assert.equal(published.status, "succeeded", published.error ?? "");
  const revision = (published.result as { sceneRevision: string }).sceneRevision;
  const job = await run(add(id, skpFile({ do: "throw-halfway" }), "other.skp"));
  assert.equal(job.status, "failed");
  assertPlainReason(job.reason);
  assert.deepEqual(scenesFolder(id), [revision]);
  assert.equal(revisions(id).length, 1);
});

test("an extract cancelled through the job's signal leaves no attempt folder and no artifact", async () => {
  await setup();
  const id = project();
  const waiting = gate("cancel");
  const job = await start(add(id, skpFile({ do: "wait-for-cancel", gate: "cancel" }), "house.skp"));
  const folder = await waiting.reached;
  assert.equal(folder, core.resolveInProject(id, `scenes/.attempt-${job.id.slice(0, 8)}`), "the reader writes into the job's attempt folder");
  assert.equal(existsSync(folder), true);
  core.cancelJob(job.id);
  assert.equal((await core.waitForJob(job.id)).status, "canceled");
  await waitUntil(() => scenesFolder(id).length === 0);
  assertNothingPublished(id);
});

test("an input deleted while its import runs: the finished extract is not published and its attempt folder is removed", async () => {
  const { skp } = await setup();
  const id = project();
  const waiting = gate("delete");
  const input = add(id, skpFile({ do: "wait-for-release", gate: "delete" }), "house.skp");
  const job = await start(input);
  const folder = await waiting.reached;
  assert.equal(existsSync(`${folder}/scene.json`), true, "the extract is complete");
  core.deleteInput(input.id);
  waiting.release();
  await core.waitForJob(job.id);
  assertNothingPublished(id);
  assert.equal(skp.calls.at(-1)?.folder, folder);
});

test("the import record of a published scene carries its revision", async () => {
  await setup();
  const id = project();
  const job = await run(add(id, skpFile({ do: "cube", tag: "record" }), "house.skp"));
  assert.equal(job.status, "succeeded", job.error ?? "");
  const revision = (job.result as { sceneRevision: string }).sceneRevision;
  const record = JSON.parse(readFileSync(core.resolveInProject(id, `scenes/${revision}/import.json`), "utf8"));
  assert.equal(record.sceneRevision, revision);
});

async function waitUntil(condition: () => boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (!condition() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 20));
}
