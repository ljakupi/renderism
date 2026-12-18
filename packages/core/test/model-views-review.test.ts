// Issue #151 (M2 · Model views), added after the review:
//
// - Whatever names the scene contract accepts in a saved view's hidden layers and parts can be stored in a
//   view's source and read back (viewSchema of @renderism/scene sets no length and no number). A source that
//   could not be read back would break the list of the whole project.
// - What is hidden is a set: its order and a name given twice change no key, so nothing goes stale.
// - A published scene whose scene.json is missing or damaged is refused in plain words: no path and no
//   technical text. publishedScenes still gives the other files' scenes, and gives the damaged one as
//   { inputId, sceneRevision, savedViews: [], problem: <a sentence> }; a scene that can be read has no `problem`.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { assertPlainProblem, DAMAGED_SCENES, GARDEN_SIDE, projectWithModel, publishRevision, SCENE_1 } from "./support/model-scene.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-model-views-review-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("../src/index.ts");
const { readScene } = await import("../../scene/src/index.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

type Hidden = { hiddenLayers: string[]; hiddenOccurrences: string[] };
const sorted = ({ hiddenLayers, hiddenOccurrences }: Hidden): Hidden => ({ hiddenLayers: [...hiddenLayers].sort(), hiddenOccurrences: [...hiddenOccurrences].sort() });
const LONG = "L".repeat(1001);

/** A project whose published scene has the saved view "Scene 1" hiding exactly this; readScene accepts the scene. */
async function projectHiding(hidden: Hidden) {
  const made = await projectWithModel(core, "Hidden names");
  const folder = core.resolveInProject(made.projectId, `scenes/${made.sceneRevision}`);
  const file = join(folder, "scene.json");
  const scene = JSON.parse(readFileSync(file, "utf8"));
  Object.assign(scene.views[0], hidden);
  // A view can hide only parts of the scene (#177), so the sofa is given the id that the view hides.
  scene.occurrences[1].id = hidden.hiddenOccurrences[0] ?? scene.occurrences[1].id;
  writeFileSync(file, JSON.stringify(scene));
  await readScene(folder); // what is asked of the views below is what the contract accepts
  return made;
}

for (const [what, hidden] of [
  ["a layer without a name", { hiddenLayers: [""], hiddenOccurrences: [] }],
  ["a layer with a name of 1001 characters", { hiddenLayers: [LONG], hiddenOccurrences: [] }],
  ["a part without an id", { hiddenLayers: [], hiddenOccurrences: [""] }],
  ["a part with an id of 1001 characters", { hiddenLayers: [], hiddenOccurrences: [LONG] }],
  ["100,001 layers", { hiddenLayers: Array.from({ length: 100_001 }, (_, i) => `Layer ${i}`), hiddenOccurrences: [] }],
] as [string, Hidden][]) {
  test(`a saved view that hides ${what} gives a model view that is stored and read back`, async () => {
    const { projectId, model, sceneRevision } = await projectHiding(hidden);
    let failure: unknown;
    try {
      await core.addModelView(projectId, { inputId: model.id, sceneRevision, savedViewId: SCENE_1.id, name: "Street", group: null, aspect: null });
    } catch (error) {
      failure = error;
    }
    const views = core.listViews(projectId); // the project can be read, whatever became of the view
    assert.equal(failure, undefined, "the view is added");
    assert.equal(views.length, 1);
    // Compared first, so that a failure does not print a hundred thousand names.
    assert.ok(JSON.stringify(sorted(views[0]!.source!.visibility)) === JSON.stringify(sorted(hidden)), "what is hidden is read back as the scene has it");
    assert.equal(core.getView(views[0]!.id)?.id, views[0]!.id);
  });
}

test("setModelVisibility takes the names the scene contract accepts, and the view is read back with them", async () => {
  const { projectId, model, sceneRevision } = await projectWithModel(core, "Set by hand");
  const view = await core.addModelView(projectId, { inputId: model.id, sceneRevision, savedViewId: null, name: "Street", group: null, aspect: null });
  const hidden = { hiddenLayers: ["", LONG], hiddenOccurrences: ["", LONG] };
  await core.setModelVisibility(view.id, hidden, 1);
  assert.ok(JSON.stringify(sorted(core.listViews(projectId)[0]!.source!.visibility)) === JSON.stringify(sorted(hidden)));
});

for (const list of ["hiddenLayers", "hiddenOccurrences"] as const) {
  test(`${list} in another order, or with one named twice, give the same geometry key, and nothing is stale`, async () => {
    const { projectId, model, sceneRevision } = await projectWithModel(core, "A set");
    const view = await core.addModelView(projectId, { inputId: model.id, sceneRevision, savedViewId: GARDEN_SIDE.id, name: "Garden", group: null, aspect: null });
    /** Hides these and gives the keys of the view's newest revision (a change of nothing may write none). */
    const keysWith = async (names: string[]) => {
      const { revision } = core.getView(view.id)!;
      await core.setModelVisibility(view.id, { hiddenLayers: [], hiddenOccurrences: [], [list]: names }, revision);
      const row = core.db().$client.prepare("SELECT geometry_key, camera_key FROM view_revisions WHERE view_id = ? ORDER BY revision DESC").get(view.id) as { geometry_key: string; camera_key: string | null };
      return { geometryKey: row.geometry_key, cameraKey: row.camera_key, lookKey: null, evidenceKey: null };
    };
    const first = await keysWith(["A", "B"]);
    for (const names of [["B", "A"], ["B", "A", "A"]]) {
      const again = await keysWith(names);
      assert.equal(again.geometryKey, first.geometryKey, names.join());
      assert.deepEqual(core.whatIsStale(first, again), { confirmation: false, drafts: false, approvals: false, crossView: false }, names.join());
    }
    assert.notEqual((await keysWith(["A"])).geometryKey, first.geometryKey, "hiding something else is still another key");
  });
}

for (const [what, damage] of Object.entries(DAMAGED_SCENES)) {
  test(`addModelView from a scene whose scene.json ${what} is refused in plain words, and nothing is stored`, async () => {
    const { projectId, model, sceneRevision } = await projectWithModel(core, "Damaged");
    damage(core.resolveInProject(projectId, `scenes/${sceneRevision}/scene.json`));
    await assert.rejects(async () => core.addModelView(projectId, { inputId: model.id, sceneRevision, savedViewId: SCENE_1.id, name: "Street", group: null, aspect: null }), (error: unknown) => {
      assertPlainProblem(core.reasonOf(error) ?? (error as Error).message, dir, sceneRevision);
      return true;
    });
    assert.deepEqual(core.listViews(projectId), []);
  });

  test(`publishedScenes gives the other model files' scenes while one scene.json ${what}, and says which failed`, async () => {
    const { projectId, model, sceneRevision } = await projectWithModel(core, "One damaged");
    const annex = core.saveInput(projectId, { filename: "annex.skp", mime: "", bytes: new Uint8Array([1]), kind: "model_3d" });
    const annexRevision = await publishRevision(core, projectId, annex);
    damage(core.resolveInProject(projectId, `scenes/${sceneRevision}/scene.json`));

    const scenes = core.publishedScenes(projectId) as { inputId: string; sceneRevision: string; savedViews: { name: string }[]; problem?: string }[];
    const good = scenes.find((scene) => scene.inputId === annex.id);
    assert.equal(good?.sceneRevision, annexRevision);
    assert.deepEqual(good?.savedViews.map((view) => view.name), [SCENE_1.name, GARDEN_SIDE.name]);
    assert.equal(good?.problem, undefined);
    const failed = scenes.find((scene) => scene.inputId === model.id);
    assert.deepEqual([failed?.sceneRevision, failed?.savedViews], [sceneRevision, []]);
    assertPlainProblem(failed?.problem, dir, sceneRevision);
  });
}
