// Issue #151 (M2 · Model views): the image render path refuses model views. A model view promises the
// building exactly as modelled, so it is never redrawn from a picture by the image model.
//
// checkRenderSource (and so renderView, which the agent's render_view calls) first resolves whether the
// source names a model view: its key "model-view/<id>", its id, or a render whose origin is one. If so it
// throws a FailureWithReason with the message for the agent and the reason for the user below, before a
// job is recorded or anything is charged. An image view in the same project still renders.
//
// Model views are made with @renderism/core's addModelView (packages/core/test/model-views.test.ts).
// The image model is replaced by a stub that counts its calls.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import sharp from "sharp";
import { projectWithModel, SCENE_1 } from "../../core/test/support/model-scene.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-model-view-refused-"));
process.env.RENDERISM_DATA_DIR = dir;
delete process.env.GEMINI_API_KEY;
delete process.env.GOOGLE_API_KEY;
const core = await import("@renderism/core");
const { checkRenderSource, registerRenderJobs, renderView } = await import("../src/index.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const FOR_THE_AGENT = "This is a view of the 3D model. It is rendered from the model, not redrawn from a picture. The image route cannot render it.";
const FOR_THE_USER = "This view comes from the 3D model, so it is rendered from the model.";

type View = { id: string; relPath: string; inputId: string | null };
const mv = core as unknown as {
  listViews(projectId: string): View[];
  addModelView(projectId: string, input: { inputId: string; sceneRevision: string; savedViewId: string | null; name: string; group: "exterior" | "interior" | null; aspect: [number, number] | null }): View | Promise<View>;
};

let calls = 0;
const image = await sharp({ create: { width: 600, height: 300, channels: 3, background: "#b8a999" } }).png().toBuffer();
registerRenderJobs({
  generate: async () => {
    calls += 1;
    return { png: image, seconds: 1, usage: null };
  },
});

/** An image view whose file can be opened: the render job decodes the picture before it sends it. */
const addPicture = (projectId: string) =>
  core.saveInput(projectId, { filename: "street-side.png", mime: "image/png", bytes: image, kind: "snapshot", size: { width: 600, height: 300 } });

async function projectWithBothRoutes() {
  const { projectId, model, sceneRevision } = await projectWithModel(core, "Both routes");
  const street = addPicture(projectId);
  const modelView = await mv.addModelView(projectId, { inputId: model.id, sceneRevision, savedViewId: SCENE_1.id, name: "Model street", group: "exterior", aspect: null });
  return { projectId, street, modelView };
}

const ledgerRows = (projectId: string) =>
  (core.db().$client.prepare("SELECT COUNT(*) AS n FROM cost_ledger WHERE project_id = ?").get(projectId) as { n: number }).n;
const renders = (projectId: string) => core.listArtifactsOfKind(projectId, "render").length;

function isTheRefusal(error: unknown) {
  assert.ok(error instanceof core.FailureWithReason, `a FailureWithReason: ${String(error)}`);
  assert.equal(error.message, FOR_THE_AGENT);
  assert.equal(error.reason, FOR_THE_USER);
  return true;
}

test("render_view with a model view's key, its id or a render whose origin is a model view is refused with the message; no job and no ledger row result", async () => {
  const { projectId, modelView } = await projectWithBothRoutes();
  assert.equal(modelView.relPath, `model-view/${modelView.id}`);
  // A render whose origin is the model view, and one made from that render.
  core.addArtifact({ projectId, kind: "render", relPath: "renders/model0001.png", meta: { source: modelView.relPath, web: "renders/model0001.webp" } });
  core.addArtifact({ projectId, kind: "render", relPath: "renders/model0002.png", meta: { source: "renders/model0001.png" } });
  const jobs = core.listJobs(projectId, 1000).length;
  const rendersBefore = renders(projectId);

  for (const [what, source] of [
    ["its key", modelView.relPath],
    ["its id", modelView.id],
    ["a render made from it", "renders/model0001.png"],
    ["the browser copy of that render", "renders/model0001.webp"],
    ["a render made from a render of it", "renders/model0002.png"],
  ] as const) {
    assert.throws(() => checkRenderSource(projectId, source), isTheRefusal, `checkRenderSource: ${what}`);
    await assert.rejects(renderView(projectId, { source }), isTheRefusal, `renderView: ${what}`);
    assert.equal(calls, 0, `${what}: the image model was not asked`);
    assert.equal(core.listJobs(projectId, 1000).length, jobs, `${what}: no job was recorded`);
    assert.equal(ledgerRows(projectId), 0, `${what}: no ledger row`);
    assert.equal(renders(projectId), rendersBefore, `${what}: no render was stored`);
  }
});

test("an image view in the same project as a model view still renders (stubbed image model)", async () => {
  const { projectId, street } = await projectWithBothRoutes();
  const before = calls;
  assert.doesNotThrow(() => checkRenderSource(projectId, street.relPath));
  const result = await renderView(projectId, { source: street.relPath });
  assert.equal(calls, before + 1);
  assert.match(result.relPath, /^renders\/.+\.png$/);
  assert.equal(core.listArtifactsOfKind(projectId, "render").filter((render) => render.meta.source === street.relPath).length, 1);
});

test("an exterior image view added to a project that has only an interior model view follows the image route unchanged", async () => {
  const { projectId, model, sceneRevision } = await projectWithModel(core, "Interior model, exterior image");
  await mv.addModelView(projectId, { inputId: model.id, sceneRevision, savedViewId: SCENE_1.id, name: "Kitchen", group: "interior", aspect: null });
  const street = addPicture(projectId);
  core.updateView(mv.listViews(projectId).find((view) => view.inputId === street.id)!.id, { group: "exterior" });
  const before = calls;
  await renderView(projectId, { source: street.relPath });
  assert.equal(calls, before + 1, "the image view is rendered by the image model, as before");
});
