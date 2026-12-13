// Issue #39 (W1 · Shot list): "An excluded view is not rendered in a run."
//
// The guarantee is kept where every render is made, the render job (renderView, which the agent's
// render_view tool calls): a render of a view the user has left out of the shot list is refused
// before the image model is asked, nothing is charged and no render is stored. The refusal names
// the view by its name in the list and says it was left out, so the agent can tell the user and
// carry on with the other views. A view that is included renders as before.
//
// The shot list's functions (listViews, updateView) are @renderism/core's; their contract is in
// packages/core/test/shot-list.test.ts. The image model is replaced by a stub that counts its calls.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import sharp from "sharp";

const dir = mkdtempSync(join(tmpdir(), "renderism-shot-list-render-"));
process.env.RENDERISM_DATA_DIR = dir;
delete process.env.GEMINI_API_KEY;
delete process.env.GOOGLE_API_KEY;
const core = await import("@renderism/core");
const { registerRenderJobs, renderView } = await import("../src/index.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

type View = { id: string; inputId: string | null; relPath: string; name: string; included: boolean };
const shot = core as unknown as {
  listViews(projectId: string): View[];
  updateView(viewId: string, patch: { name?: string; included?: boolean }): View;
};

let calls = 0;
const image = await sharp({ create: { width: 600, height: 300, channels: 3, background: "#b8a999" } }).png().toBuffer();
registerRenderJobs({
  generate: async () => {
    calls += 1;
    return { png: image, seconds: 1, usage: null };
  },
});

async function projectWithTwoViews() {
  const projectId = core.createProject({ title: "Leave a view out" }).id;
  const add = (filename: string) => core.saveInput(projectId, { filename, mime: "image/png", bytes: image, kind: "snapshot", size: { width: 600, height: 300 } });
  const street = add("street-side.png");
  const above = add("from-above.png");
  const viewOf = (inputId: string) => {
    const view = shot.listViews(projectId).find((candidate) => candidate.inputId === inputId);
    assert.ok(view, "every uploaded view is in the shot list");
    return view;
  };
  return { projectId, street, above, viewOf };
}

const rendersOf = (projectId: string, source: string) => core.listArtifacts(projectId, 1000).filter((a) => a.kind === "render" && a.meta.source === source);

test("excluded view: a render of a view left out of the shot list is refused before the image model is asked, naming the view, and nothing is charged or stored", async () => {
  const { projectId, above, viewOf } = await projectWithTwoViews();
  shot.updateView(viewOf(above.id).id, { name: "Bird's-eye from the north", included: false });
  const before = calls;

  await assert.rejects(
    renderView(projectId, { source: above.relPath }),
    (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      assert.ok(message.includes("Bird's-eye from the north"), `the refusal names the view by its name in the list: ${message}`);
      assert.match(message, /left out|excluded|not included/i, `the refusal says the view was left out: ${message}`);
      return true;
    },
  );
  assert.equal(calls, before, "the image model was not asked");
  assert.equal(core.costSummary(projectId).spentUsd, 0, "nothing was charged");
  assert.deepEqual(rendersOf(projectId, above.relPath), [], "no render of the view was stored");
});

test("excluded view: the other, included view of the same project still renders", async () => {
  const { projectId, street, above, viewOf } = await projectWithTwoViews();
  shot.updateView(viewOf(above.id).id, { included: false });
  const before = calls;
  const result = await renderView(projectId, { source: street.relPath });
  assert.equal(calls, before + 1);
  assert.match(result.relPath, /^renders\/.+\.png$/);
  assert.equal(rendersOf(projectId, street.relPath).length, 1);
});

test("excluded view: included again, the view renders", async () => {
  const { projectId, above, viewOf } = await projectWithTwoViews();
  const view = viewOf(above.id);
  shot.updateView(view.id, { included: false });
  await assert.rejects(renderView(projectId, { source: above.relPath }));
  shot.updateView(view.id, { included: true });
  await renderView(projectId, { source: above.relPath });
  assert.equal(rendersOf(projectId, above.relPath).length, 1);
});
