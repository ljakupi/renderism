// Issue #151 (M2 · Model views), added after the review: equal bytes give the same scene revision, which
// is published once (#150). Each model file in the project whose import succeeded still offers that
// revision (publishedScenes) and can have views added (addModelView), whichever upload was read first.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mockAdapter, skpFile, temporaryData } from "./support/scene-files.ts";

const { remove } = temporaryData();
const core = await import("@renderism/core");
const scene = await import("../src/index.ts");
after(() => { core.closeDb(); remove(); });
scene.registerSceneJobs();
scene.registerSceneAdapter(mockAdapter({ kind: "sketchup", sceneRevision: scene.sceneRevision }));

/** Add a SketchUp file and import it; gives the file and the revision its import gave. */
async function addAndImport(projectId: string, filename: string, bytes: Uint8Array) {
  const input = core.saveInput(projectId, { filename, mime: "", bytes });
  const job = scene.startSceneImport(input);
  assert.ok(job);
  const { status, error, result } = await core.waitForJob(job.id);
  assert.equal(status, "succeeded", error ?? "");
  return { input, sceneRevision: (result as { sceneRevision: string }).sceneRevision };
}
async function assertOffered(projectId: string, { input, sceneRevision }: Awaited<ReturnType<typeof addAndImport>>) {
  const offered = core.publishedScenes(projectId).find((candidate) => candidate.inputId === input.id);
  assert.equal(offered?.sceneRevision, sceneRevision, `${input.filename} offers its revision`);
  assert.deepEqual(offered?.savedViews.map((view) => view.name), ["Street"]);
  const view = await core.addModelView(projectId, { inputId: input.id, sceneRevision, savedViewId: "view-0", name: "Street", group: null, aspect: null });
  assert.equal(view.source?.inputId, input.id);
  assert.deepEqual(view.holds, []);
}

test("a model file removed and added again with the same bytes offers its revision once it is imported", async () => {
  const { id } = core.createProject({ title: "Added again" });
  const bytes = skpFile({ do: "cube", tag: "again" });
  const first = await addAndImport(id, "house.skp", bytes);
  core.deleteInput(first.input.id);
  const second = await addAndImport(id, "house.skp", bytes);
  assert.equal(second.sceneRevision, first.sceneRevision);
  await assertOffered(id, second);
  assert.equal(core.publishedScenes(id).length, 1, "the removed file offers nothing");
});

test("two model files with the same bytes each offer the revision, and one still does when the other is removed", async () => {
  const { id } = core.createProject({ title: "Twice" });
  const bytes = skpFile({ do: "cube", tag: "twice" });
  const first = await addAndImport(id, "house.skp", bytes);
  const copy = await addAndImport(id, "house copy.skp", bytes);
  await assertOffered(id, first);
  await assertOffered(id, copy);
  core.deleteInput(first.input.id);
  await assertOffered(id, copy);
});
