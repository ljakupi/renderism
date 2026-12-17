// Issue #150: a reader that cannot run on this machine (the FBX worker is not built) refuses its files
// in plain words; files of the other reader are imported as usual.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fbxFile, INTERNAL_WORDS, mockAdapter, skpFile, temporaryData, type MockAdapter } from "./support/scene-files.ts";

const { remove } = temporaryData();
const core = await import("@renderism/core");
after(() => { core.closeDb(); remove(); });
const load = () => import("../src/index.ts");

let ready: Promise<{ scene: Awaited<ReturnType<typeof load>>; skp: MockAdapter; fbx: MockAdapter }> | undefined;
const setup = () => (ready ??= (async () => {
  const scene = await load();
  scene.registerSceneJobs();
  const skp = mockAdapter({ kind: "sketchup", sceneRevision: scene.sceneRevision });
  const fbx = mockAdapter({ kind: "archicad", sceneRevision: scene.sceneRevision, available: () => ({ ok: false, reason: "the FBX worker binary is not built" }) });
  scene.registerSceneAdapter(skp);
  scene.registerSceneAdapter(fbx);
  return { scene, skp, fbx };
})());

test("with the FBX reader unavailable, an .fbx upload's job fails with reader-unavailable in plain words; an .skp upload in the same project still publishes", async () => {
  const { scene, fbx } = await setup();
  const id = core.createProject({ title: "Unavailable" }).id;
  const fbxJob = scene.startSceneImport(core.saveInput(id, { filename: "house.fbx", mime: "", bytes: fbxFile() }));
  assert.ok(fbxJob, "an .fbx file is taken by a registered reader");
  const failed = await core.waitForJob(fbxJob.id);
  assert.equal(failed.status, "failed");
  assert.match(failed.error ?? "", /reader-unavailable/);
  assert.match(failed.reason ?? "", /^[A-Z].{14,}[.!]$/s, `the reason is a sentence: ${failed.reason}`);
  assert.notEqual(failed.reason, core.GENERAL_REASON);
  assert.doesNotMatch(failed.reason ?? "", INTERNAL_WORDS);
  assert.deepEqual(fbx.calls, [], "the unavailable reader is not started");

  const skpJob = scene.startSceneImport(core.saveInput(id, { filename: "house.skp", mime: "", bytes: skpFile() }));
  assert.ok(skpJob);
  const done = await core.waitForJob(skpJob.id);
  assert.equal(done.status, "succeeded", done.error ?? "");
  const artifacts = core.listArtifactsOfKind(id, "scene_revision");
  assert.equal(artifacts.length, 1);
  assert.equal(artifacts[0]!.meta.adapter, "mock-skp");
});
