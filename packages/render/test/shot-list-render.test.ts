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
import { existsSync, mkdtempSync, rmSync } from "node:fs";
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

// ---------------------------------------------------------------------------------------------
// Added after the code review: the refusal cannot be got round by naming the same image another
// way. The image model is asked nothing and nothing is charged, whether the left-out view is asked
// for by another spelling of its file's path, or through one of its own earlier renders used as the
// source. (Refused with any message: naming the view as left out, or refusing the spelling itself.)
// ---------------------------------------------------------------------------------------------

async function assertRefusedFree(projectId: string, source: string, what: string) {
  const before = calls;
  const spent = core.costSummary(projectId).spentUsd;
  const renders = core.listArtifacts(projectId, 1000).filter((a) => a.kind === "render").length;
  await assert.rejects(renderView(projectId, { source }), `${what} (${source}) is refused`);
  assert.equal(calls, before, `${what}: the image model was not asked`);
  assert.equal(core.costSummary(projectId).spentUsd, spent, `${what}: nothing was charged`);
  assert.equal(core.listArtifacts(projectId, 1000).filter((a) => a.kind === "render").length, renders, `${what}: no render was stored`);
}

test("excluded view: asked for by another spelling of its path, with ./ or a detour through its folder, the view left out is still refused, free", async () => {
  const { projectId, above, viewOf } = await projectWithTwoViews();
  shot.updateView(viewOf(above.id).id, { included: false });
  const file = above.relPath.replace(/^inputs\//, "");
  for (const [what, source] of [
    ["with ./", `inputs/./${file}`],
    ["with ./ in front", `./inputs/${file}`],
    ["with a doubled slash", `inputs//${file}`],
    ["through its folder", `inputs/../inputs/${file}`],
  ] as const) {
    await assertRefusedFree(projectId, source, what);
  }
});

test("excluded view: asked for with its path in other capitals, on a disk that ignores case, the view left out is still refused, free", async (t) => {
  const { projectId, above, viewOf } = await projectWithTwoViews();
  const variant = above.relPath.replace("from-above", "From-Above");
  if (!existsSync(core.resolveInProject(projectId, variant))) {
    t.skip("this disk tells capitals apart, so the other spelling names no file");
    return;
  }
  shot.updateView(viewOf(above.id).id, { included: false });
  await assertRefusedFree(projectId, variant, "in other capitals");
  await assertRefusedFree(projectId, above.relPath.toUpperCase().replace(/^INPUTS\//, "inputs/"), "the file name in capitals");
});

test("excluded view: one of its own earlier renders given as the source is refused, free, while the view is left out", async () => {
  const { projectId, above, viewOf } = await projectWithTwoViews();
  const earlier = await renderView(projectId, { source: above.relPath });
  shot.updateView(viewOf(above.id).id, { included: false });
  await assertRefusedFree(projectId, earlier.relPath, "an earlier render of the view");
  await assertRefusedFree(projectId, earlier.webPath, "the browser copy of an earlier render of the view");
});

// Added after the code review: a refusal leaves nothing behind that the page would show as a
// failed render of the view (the Render tile and the views panel say "Failed" for a failed job),
// and a render made from one of the view's renders is also the view's.

test("excluded view: a refused render leaves no render job of the view behind, so nothing on the page says it failed", async () => {
  const { projectId, above, viewOf } = await projectWithTwoViews();
  shot.updateView(viewOf(above.id).id, { included: false });
  await assert.rejects(renderView(projectId, { source: above.relPath }));
  const jobs = core.listJobsOfType(projectId, "render.view");
  assert.deepEqual(jobs.map((job) => [job.status, (job.payload as { source?: string }).source]), [], "no render job, failed or otherwise, was recorded");
});

test("excluded view: a render made from one of its renders, given as the source, is refused, free, while the view is left out", async () => {
  const { projectId, above, viewOf } = await projectWithTwoViews();
  const first = await renderView(projectId, { source: above.relPath });
  const second = await renderView(projectId, { source: first.relPath });
  shot.updateView(viewOf(above.id).id, { included: false });
  await assertRefusedFree(projectId, second.relPath, "a render of a render of the view");
});

// Added after the second code review: however long the chain of renders-of-renders, the last one
// is still the left-out view's. (Building the chain while the view is included also shows that a
// long chain of an included view keeps rendering: no depth limit refuses it.)

test("excluded view: a render more than 10 renders down a chain from the view is refused, free, while the view is left out", async () => {
  const { projectId, above, viewOf } = await projectWithTwoViews();
  const chain: string[] = [];
  let source = above.relPath;
  for (let depth = 1; depth <= 12; depth++) {
    const made = await renderView(projectId, { source });
    chain.push(made.relPath);
    source = made.relPath;
  }
  shot.updateView(viewOf(above.id).id, { included: false });
  await assertRefusedFree(projectId, chain[9]!, "the 10th render down the chain");
  await assertRefusedFree(projectId, chain[10]!, "the 11th render down the chain");
  await assertRefusedFree(projectId, chain[11]!, "the 12th render down the chain");
});
