// Issue #151 (M2 · Model views), added after the review: check_render and set_final_render refuse a view
// of the 3D model as render_view does, with the same message: the view itself (its key or its id), a render
// of it, and a render made from that render. Refused before the paid request, with a check stored or
// without, and nothing is marked as the chosen version. The checking model is answered by
// support/checker-service.ts, at no cost.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { projectWithModel, SCENE_1 } from "../../core/test/support/model-scene.ts";
import { answerChecks } from "./support/checker-service.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-agent-model-views-check-"));
process.env.RENDERISM_DATA_DIR = dir;
for (const key of ["RENDERISM_STUB_AGENT", "RENDERISM_STUB_IMAGE_MODEL"]) delete process.env[key];
const sharp = createRequire(new URL("../../render/package.json", import.meta.url))("sharp") as typeof import("../../render/node_modules/sharp");
const core = await import("@renderism/core");
const { projectTools } = await import("../src/tools.ts");
const realFetch = globalThis.fetch;
after(() => {
  globalThis.fetch = realFetch;
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const FOR_THE_AGENT = "This is a view of the 3D model. It is rendered from the model, not redrawn from a picture. The image route cannot render it.";
const picture = await sharp({ create: { width: 1400, height: 700, channels: 3, background: "#b8a999" } }).png().toBuffer();

/** A model view, a render of it (A) and a render made from A (B), both files there to be compared. */
async function project(check?: { findings: [] }) {
  const { projectId, model, sceneRevision } = await projectWithModel(core, "Checks of a model view");
  const view = await core.addModelView(projectId, { inputId: model.id, sceneRevision, savedViewId: SCENE_1.id, name: "Model street", group: null, aspect: null });
  const add = (relPath: string, source: string) => {
    writeFileSync(core.resolveInProject(projectId, relPath), picture);
    core.addArtifact({ projectId, kind: "render", relPath, meta: { source, width: 1400, height: 700, camera: { moved: false, scale: 1, shiftX: 0, shiftY: 0 }, ...(check ? { check } : {}) } });
  };
  add("renders/a.png", view.relPath);
  add("renders/b.png", "renders/a.png");
  return { projectId, view };
}
type Tool = { handler: (input: unknown, extra: unknown) => Promise<{ isError?: boolean; content: { type: string; text?: string }[] }> };
async function call(projectId: string, name: "check_render" | "set_final_render", render: string) {
  const tool = (projectTools(projectId, new AbortController().signal) as unknown as Record<string, Tool | undefined>)[name];
  assert.ok(tool, name);
  const result = await tool.handler(name === "set_final_render" ? { render, caveats: "", notes: [] } : { render }, {});
  return { refused: result.isError === true, text: result.content.map((part) => part.text ?? "").join("\n") };
}
const renderMetas = (projectId: string) => core.listArtifactsOfKind(projectId, "render").map(({ relPath, meta }) => [relPath, meta]);


/** Each of these is refused with the message; the checking model is not asked, nothing is charged and no render changes. */
async function assertRefused(projectId: string, name: "check_render" | "set_final_render", named: readonly string[]) {
  const requests = answerChecks([]);
  const before = renderMetas(projectId);
  for (const render of named) {
    const { refused, text } = await call(projectId, name, render);
    assert.equal(requests.length, 0, `${render}: the checking model was not asked`);
    assert.equal(refused, true, `${render}: ${text}`);
    assert.ok(text.includes(FOR_THE_AGENT), `${render}: ${text}`);
  }
  assert.equal(core.costSummary(projectId).spentUsd, 0);
  assert.deepEqual(renderMetas(projectId), before, "no check and no choice was stored");
}

for (const name of ["check_render", "set_final_render"] as const) {
  for (const [how, check] of [["not checked yet", undefined], ["with a check stored", { findings: [] as [] }]] as const) {
    for (const [what, render] of [["a render of a model view", "renders/a.png"], ["a render made from a render of a model view", "renders/b.png"]] as const) {
      test(`${name} refuses ${what}, ${how}`, async () => {
        const { projectId } = await project(check);
        await assertRefused(projectId, name, [render]);
      });
    }
  }

  test(`${name} refuses a model view itself, by its key and by its id, with the same message`, async () => {
    const { projectId, view } = await project();
    await assertRefused(projectId, name, [view.relPath, view.id]);
  });
}
