// Issue #151 (M2 · Model views), added after GREEN: what the Model card offers to make views from.
//
//   GET /api/projects/<id>/model-scenes -> 200 { scenes: { inputId, sceneRevision, savedViews: { id, name }[] }[] }
//     the newest published revision of each model file (publishedScenes of @renderism/core)
//     a scene that cannot be read any more: { inputId, sceneRevision, savedViews: [], problem: <a sentence> }
//     404 { error } for a project that is not there
import "./support/route-loader.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { assertPlainProblem, DAMAGED_SCENES, GARDEN_SIDE, projectWithModel, publishRevision, SCENE_1 } from "../../../packages/core/test/support/model-scene.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-model-scenes-route-"));
process.env.RENDERISM_DATA_DIR = dir;
process.env.BLENDER_BIN = join(dir, "no-blender");
const core = await import("@renderism/core");
const { GET } = await import("../app/api/projects/[id]/model-scenes/route.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

async function get(id: string) {
  const response = await GET(new Request("http://localhost:3100/api/x"), { params: Promise.resolve({ id }) });
  return { status: response.status, body: await response.json() };
}

test("GET model-scenes gives the newest published revision of the model file with its saved views", async () => {
  const { projectId, model, sceneRevision: old } = await projectWithModel(core, "Scenes");
  const newest = await publishRevision(core, projectId, model);
  core.db().$client.prepare("UPDATE artifacts SET created_at = 1000 WHERE project_id = ? AND rel_path = ?").run(projectId, `scenes/${old}/scene.json`);
  const { status, body } = await get(projectId);
  assert.equal(status, 200);
  assert.deepEqual(body.scenes, [{
    inputId: model.id, sceneRevision: newest,
    savedViews: [{ id: SCENE_1.id, name: SCENE_1.name }, { id: GARDEN_SIDE.id, name: GARDEN_SIDE.name }],
  }]);
});

test("GET model-scenes is empty while no model file was read, and answers 404 for a project that is not there", async () => {
  const { id } = core.createProject({ title: "Empty" });
  assert.deepEqual(await get(id), { status: 200, body: { scenes: [] } });
  const missing = await get("00000000-0000-4000-8000-000000000000");
  assert.equal(missing.status, 404);
  assert.ok(missing.body.error);
});

test("GET model-scenes gives the scenes that can be read beside one that cannot, with a plain sentence for that one", async () => {
  const { projectId, model, sceneRevision } = await projectWithModel(core, "One damaged");
  const annex = core.saveInput(projectId, { filename: "annex.skp", mime: "", bytes: new Uint8Array([1]), kind: "model_3d" });
  await publishRevision(core, projectId, annex);
  DAMAGED_SCENES["is missing"]!(core.resolveInProject(projectId, `scenes/${sceneRevision}/scene.json`));
  const { status, body } = await get(projectId);
  assert.equal(status, 200, JSON.stringify(body));
  const scenes = new Map<string, { savedViews: unknown[]; problem?: string }>(body.scenes.map((scene: { inputId: string }) => [scene.inputId, scene]));
  assert.equal(scenes.get(annex.id)?.savedViews.length, 2);
  assert.deepEqual(scenes.get(model.id)?.savedViews, []);
  assertPlainProblem(scenes.get(model.id)?.problem, dir, sceneRevision);
});
