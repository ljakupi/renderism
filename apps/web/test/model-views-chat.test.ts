// Issue #151 (M2 · Model views), added after GREEN: the turns that render named views are of the image
// route, so the chat route refuses a model view for them.
//
//   POST /api/projects/<id>/chat { text, newSun: { views } }        4xx { error } when one of them is a model view
//   POST /api/projects/<id>/chat { text, needsChanges: { view } }   4xx { error } for a model view, also one with a render
//   POST /api/projects/<id>/chat { text, findSides: true }          4xx { error } when the project has model views only
//   In each case no turn starts, nothing is added to the transcript and the view's review stays.
import "./support/route-loader.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { addImageView, projectWithModel, SCENE_1 } from "../../../packages/core/test/support/model-scene.ts";
import { agentCalls } from "./support/route-loader.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-model-views-chat-"));
process.env.RENDERISM_DATA_DIR = dir;
for (const key of ["GEMINI_API_KEY", "GOOGLE_API_KEY", "RENDERISM_STUB_AGENT", "RENDERISM_STUB_IMAGE_MODEL"]) delete process.env[key];
process.env.ANTHROPIC_API_KEY = "unit-test-placeholder-the-sdk-is-replaced";
process.env.ANTHROPIC_BASE_URL = "http://127.0.0.1:9";
const core = await import("@renderism/core");
const agent = await import("@renderism/agent");
const { POST } = await import("../app/api/projects/[id]/chat/route.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

async function project(title: string) {
  const { projectId, model, sceneRevision } = await projectWithModel(core, title);
  const modelView = await core.addModelView(projectId, { inputId: model.id, sceneRevision, savedViewId: SCENE_1.id, name: "Model street", group: null, aspect: null });
  return { projectId, modelView };
}
async function assertRefused(projectId: string, body: object, what: string) {
  const calls = agentCalls().length;
  const request = new Request("http://localhost:3100/api/x", { method: "POST", headers: { host: "localhost:3100" }, body: JSON.stringify(body) });
  const response = await POST(request, { params: Promise.resolve({ id: projectId }) });
  const answer = (await response.json()) as { error?: string };
  assert.ok(response.status >= 400 && response.status < 500, `${what}: ${response.status} ${JSON.stringify(answer)}`);
  assert.ok(answer.error?.trim(), `${what}: says why`);
  assert.equal(agent.isAgentRunning(projectId), false, `${what}: no turn runs`);
  assert.equal(agentCalls().length, calls, `${what}: no turn was started`);
  assert.deepEqual(core.listMessages(projectId), [], `${what}: nothing in the transcript`);
}

test("rendering with the sun refuses a model view, alone or together with an image view", async () => {
  const { projectId, modelView } = await project("New sun");
  const street = addImageView(core, projectId);
  const image = core.listViews(projectId).find((view) => view.inputId === street.id)!;
  core.setSides(projectId, { sides: [{ name: "street side", faces: 0 }], cameras: [{ view: street.relPath, looks: 180, shows: ["street side"] }], north: null });
  core.setSun(projectId, { direction: 30, height: 20, light: "clear", why: "The shadow falls to the right." });
  for (const views of [[modelView.id], [image.id, modelView.id]]) {
    await assertRefused(projectId, { text: "Render again with the new sun.", newSun: { views } }, `${views.length} views`);
  }
});

test("needs changes refuses a model view, also one that has a render, and its review stays", async () => {
  const { projectId, modelView } = await project("Needs changes");
  const body = { text: "The wall should be plain.", needsChanges: { view: modelView.id } };
  await assertRefused(projectId, body, "without a render");
  core.addArtifact({ projectId, kind: "render", relPath: "renders/model0001.png", meta: { source: modelView.relPath } });
  await assertRefused(projectId, body, "with a render");
  const view = core.getView(modelView.id)!;
  assert.deepEqual([view.review, view.reviewNote], [null, ""]);
});

test("working out the sides of the building is refused while the project has model views only", async () => {
  const { projectId } = await project("Find sides");
  await assertRefused(projectId, { text: "Work out the sides.", findSides: true }, "model views only");
});
