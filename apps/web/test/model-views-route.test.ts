// Issue #151 (M2 · Model views): the API of a project's views.
//
//   POST /api/projects/<id>/views  { inputId, sceneRevision, savedViewId: string | null, name, group: "exterior" | "interior" | null, aspect: [w, h] | null }
//        -> 201 { view }   the model view, as addModelView of @renderism/core stores it, with `route: "model"`
//        -> 4xx { error }  a refusal (another project's input, an image input, an unpublished revision,
//                          an unknown saved view) with its message; nothing stored
//        -> 404 { error }  for a project that is not there
//   GET  /api/projects/<id>/views
//        -> 200 { views }  every view in the list's order with its `route`; a model view also with its
//                          `source` and `revision`
import "./support/route-loader.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { addImageView, assertPlainProblem, DAMAGED_SCENES, newRevisionName, projectWithModel, SCENE_1 } from "../../../packages/core/test/support/model-scene.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-model-views-route-"));
process.env.RENDERISM_DATA_DIR = dir;
process.env.BLENDER_BIN = join(dir, "no-blender");
const core = await import("@renderism/core");
const views = await import("../app/api/projects/[id]/views/route.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

type Handler = (request: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
const handlers = views as unknown as { GET?: Handler; POST?: Handler };
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

async function get(id: string) {
  assert.ok(handlers.GET, "the route answers GET");
  const response = await handlers.GET(new Request("http://localhost:3100/api/x"), ctx(id));
  return { status: response.status, body: await response.json() };
}
async function post(id: string, body: unknown) {
  assert.ok(handlers.POST, "the route answers POST");
  const response = await handlers.POST(new Request("http://localhost:3100/api/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), ctx(id));
  return { status: response.status, body: await response.json() };
}

test("POST adds a model view from a saved view, and GET returns every view with its route and, for the model view, its source and revision", async () => {
  const { projectId, model, sceneRevision } = await projectWithModel(core, "Route");
  const street = addImageView(core, projectId);
  const added = await post(projectId, { inputId: model.id, sceneRevision, savedViewId: SCENE_1.id, name: "Street corner", group: "exterior", aspect: null });
  assert.equal(added.status, 201, JSON.stringify(added.body));
  assert.equal(added.body.view.name, "Street corner");
  assert.equal(added.body.view.route, "model");

  const listed = await get(projectId);
  assert.equal(listed.status, 200);
  const [image, modelView] = listed.body.views;
  assert.equal(listed.body.views.length, 2);
  assert.equal(image.relPath, street.relPath);
  assert.equal(image.route, "image");
  assert.equal(image.source, null);
  assert.equal(modelView.id, added.body.view.id);
  assert.equal(modelView.route, "model");
  assert.equal(modelView.revision, 1);
  assert.deepEqual(modelView.source, {
    kind: "model", inputId: model.id, sceneRevision, savedViewId: SCENE_1.id, camera: null, aspect: null,
    visibility: { hiddenLayers: ["Furniture"], hiddenOccurrences: ["occurrence-1"] },
  });
});

test("POST adds a new view of the model without a saved view", async () => {
  const { projectId, model, sceneRevision } = await projectWithModel(core, "Route, by hand");
  const added = await post(projectId, { inputId: model.id, sceneRevision, savedViewId: null, name: "New view", group: null, aspect: null });
  assert.equal(added.status, 201, JSON.stringify(added.body));
  const [view] = (await get(projectId)).body.views;
  assert.equal(view.route, "model");
  assert.deepEqual(view.source.visibility, { hiddenLayers: [], hiddenOccurrences: [] });
  assert.equal(view.source.savedViewId, null);
});

test("POST refuses an unpublished revision and an unknown saved view with a message, and stores nothing", async () => {
  const { projectId, model, sceneRevision } = await projectWithModel(core, "Route, refused");
  for (const body of [
    { inputId: model.id, sceneRevision: newRevisionName(), savedViewId: SCENE_1.id, name: "A", group: null, aspect: null },
    { inputId: model.id, sceneRevision, savedViewId: "view-nowhere", name: "B", group: null, aspect: null },
  ]) {
    const refused = await post(projectId, body);
    assert.ok(refused.status >= 400 && refused.status < 500, `refused with a 4xx: ${refused.status}`);
    assert.equal(typeof refused.body.error, "string");
    assert.ok(refused.body.error.trim().length > 0);
  }
  assert.deepEqual((await get(projectId)).body.views, []);
});

test("a project that is not there answers 404", async () => {
  const missing = "00000000-0000-4000-8000-000000000000";
  assert.equal((await get(missing)).status, 404);
  assert.equal((await post(missing, { inputId: "x", sceneRevision: newRevisionName(), savedViewId: null, name: "A", group: null, aspect: null })).status, 404);
});

for (const [what, damage] of Object.entries(DAMAGED_SCENES)) {
  test(`POST from a scene whose scene.json ${what} answers in plain words, without a path or technical text`, async () => {
    const { projectId, model, sceneRevision } = await projectWithModel(core, "Route, damaged");
    damage(core.resolveInProject(projectId, `scenes/${sceneRevision}/scene.json`));
    const refused = await post(projectId, { inputId: model.id, sceneRevision, savedViewId: SCENE_1.id, name: "A", group: null, aspect: null });
    assert.ok(refused.status >= 400, `${refused.status}`);
    assertPlainProblem(refused.body.error, dir, sceneRevision);
    assert.deepEqual((await get(projectId)).body.views, []);
  });
}
