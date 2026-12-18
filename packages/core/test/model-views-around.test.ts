// Issue #151 (M2 · Model views), added after GREEN: what the rest of the core does with model views.
//
//   setSides and setRequestedChanges take image views only: a model view has no picture to read a sun
//     camera from, or to place a change in. viewsToRenderAgain never names a model view: what it names
//     is rendered again by the image model.
//   publishedScenes(projectId): { inputId, sceneRevision, savedViews: { id, name, ... }[] }[]
//     the newest published revision of each model file that is in the project, with its saved views.
//   Deleting a project removes its rows of view_revisions. Removing a model file emits views.updated.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { addImageView, projectWithModel, publishRevision, SCENE_1 } from "./support/model-scene.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-model-views-around-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("../src/index.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

async function projectWithBoth(title: string) {
  const { projectId, model, sceneRevision } = await projectWithModel(core, title);
  const street = addImageView(core, projectId);
  const image = core.listViews(projectId).find((view) => view.inputId === street.id)!;
  const modelView = await core.addModelView(projectId, { inputId: model.id, sceneRevision, savedViewId: SCENE_1.id, name: "Model street", group: null, aspect: null });
  return { projectId, model, sceneRevision, image, modelView };
}
const revisionRows = (projectId: string) =>
  (core.db().$client.prepare("SELECT COUNT(*) AS n FROM view_revisions WHERE project_id = ?").get(projectId) as { n: number }).n;
/** When an artifact was registered, set by the test so that "newest" does not hang on the clock. */
const registeredAt = (projectId: string, revision: string, time: number) =>
  core.db().$client.prepare("UPDATE artifacts SET created_at = ? WHERE project_id = ? AND rel_path = ?").run(time, projectId, `scenes/${revision}/scene.json`);

test("a sun camera for a model view is refused and nothing is stored; one for an image view is stored", async () => {
  const { projectId, image, modelView } = await projectWithBoth("Sun cameras");
  const sides = (view: string) => ({ sides: [{ name: "street side", faces: 0 }], cameras: [{ view, looks: 180, shows: ["street side"] }], north: null });
  assert.throws(() => core.setSides(projectId, sides(modelView.relPath)));
  assert.equal(core.requireProject(projectId).sides, null);
  assert.equal(core.setSides(projectId, sides(image.relPath)).sides?.cameras[0]?.view, image.relPath);
});

test("a requested change cannot be placed in a model view, and nothing is stored", async () => {
  const { projectId, image, modelView } = await projectWithBoth("Change placed in a model view");
  core.setViewMarks(image.id, [{ id: "bench", shape: "point", kind: "add", points: [[0.4, 0.6]], note: "" }]);
  assert.throws(() => core.setRequestedChanges(projectId, [{ marks: ["bench"], what: "a timber bench", alsoIn: [{ view: modelView.relPath, shape: "point", points: [[0.5, 0.5]] }] }]));
  assert.equal(core.requestedChanges(projectId), null);
});

test("viewsToRenderAgain names the image view whose render was made with other changes, never a model view", async () => {
  const { projectId, image, modelView } = await projectWithBoth("Render again");
  // Both renders were made with a change whose mark is gone since.
  const changes = [{ id: "c1", kind: "add", what: "a bench", marks: ["gone"], places: [], drawnAs: { gone: "a mark" } }];
  for (const [index, view] of [image, modelView].entries()) core.addArtifact({ projectId, kind: "render", relPath: `renders/r${index}.png`, meta: { source: view.relPath, changes } });
  assert.deepEqual(core.viewsToRenderAgain(projectId).map((view) => view.name), [image.name]);
});

test("publishedScenes gives the newest published revision of each model file in the project, with its saved views", async () => {
  const { projectId, model, sceneRevision: first } = await projectWithModel(core, "Scenes");
  const second = await publishRevision(core, projectId, model);
  const add = (filename: string) => core.saveInput(projectId, { filename, mime: "application/octet-stream", bytes: new Uint8Array([1]), kind: "model_3d" });
  const annex = add("annex.skp");
  const annexRevision = await publishRevision(core, projectId, annex);
  add("not-read.skp");
  await projectWithModel(core, "Another project");
  const scenes = () => new Map(core.publishedScenes(projectId).map((scene) => [scene.inputId, scene]));

  registeredAt(projectId, first, 1000);
  registeredAt(projectId, second, 2000);
  assert.deepEqual([...scenes().keys()].sort(), [model.id, annex.id].sort(), "one entry per model file that was read");
  assert.equal(scenes().get(model.id)?.sceneRevision, second);
  assert.equal(scenes().get(annex.id)?.sceneRevision, annexRevision);
  assert.deepEqual(scenes().get(model.id)?.savedViews.map((view) => view.name), ["Scene 1", "Garden side"]);

  registeredAt(projectId, first, 3000);
  assert.equal(scenes().get(model.id)?.sceneRevision, first, "newest by when it was published, not by its place in the table");

  core.deleteInput(model.id);
  assert.deepEqual([...scenes().keys()], [annex.id], "a removed model file offers no views");
});

test("deleting a project removes its view_revisions rows and leaves those of another project", async () => {
  const gone = await projectWithBoth("Deleted");
  const kept = await projectWithBoth("Kept");
  await core.setModelVisibility(gone.modelView.id, { hiddenLayers: [], hiddenOccurrences: [] }, 1);
  assert.equal(revisionRows(gone.projectId), 2);
  core.deleteProject(gone.projectId);
  assert.equal(revisionRows(gone.projectId), 0);
  assert.equal(revisionRows(kept.projectId), 1);
});

test("removing a model file emits views.updated with its views held", async () => {
  const { projectId, model, modelView } = await projectWithBoth("Removal is announced");
  const lists: { id: string; holds: { code: string }[] }[][] = [];
  const stop = core.subscribe(projectId, (event) => {
    if (event.type === "views.updated") lists.push(event.views);
  });
  try {
    core.deleteInput(model.id);
  } finally {
    stop();
  }
  const view = lists.at(-1)?.find((candidate) => candidate.id === modelView.id);
  assert.deepEqual(view?.holds.map((hold) => hold.code), ["source-missing"]);
});
