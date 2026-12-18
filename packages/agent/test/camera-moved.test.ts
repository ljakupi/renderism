// Issue #22 (C2 · Automatic retry when the camera moved): what the assistant is told.
//
//   render_view's text says "the camera moved twice" when the automatic retry moved too, with the
//   size of the change in percent, so the assistant can change its request and tell the user. It
//   says nothing of the kind when the retry came out right, or when there was none. When the
//   project's budget has no room for the retry, it says that the camera moved and that no second
//   attempt was made.
//   <project_state> never offers a rejected attempt as a view's latest render.
//
// The check, the retry and the stored fields are @renderism/render's
// (packages/render/test/camera-moved.test.ts). The image model is stubbed; nothing is paid.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { enlarged, renderOf, sampleView } from "../../verification/test/support/camera-images.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-agent-camera-moved-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("@renderism/core");
const { registerRenderJobs } = await import("@renderism/render");
const { projectStateBlock } = await import("../src/prompt.ts");
const { projectTools } = await import("../src/tools.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

function projectWithView() {
  const { id } = core.createProject({ title: "Moved camera" });
  const view = core.saveInput(id, {
    filename: "street-side.jpg", mime: "image/jpeg", bytes: sampleView("street-side.jpg"), kind: "snapshot", size: { width: 1480, height: 740 },
  });
  return { id, source: view.relPath };
}

/** What render_view tells the assistant when attempt n shows the building `scales[n]` times as large as its source. */
async function toldAfter(...scales: number[]): Promise<{ text: string; calls: number }> {
  return toldWithBudget(core.DEFAULT_BUDGET_USD, ...scales);
}
async function toldWithBudget(budgetUsd: number, ...scales: number[]): Promise<{ text: string; calls: number }> {
  let calls = 0;
  registerRenderJobs({
    generate: async (parts) => {
      const scale = scales[calls];
      calls += 1;
      if (scale === undefined) throw new Error(`the image model was asked ${calls} times`);
      const source = parts.flatMap((part) => ("image" in part ? [part.image.data] : []))[0]!;
      return { png: await renderOf(Buffer.from(source, "base64"), (image) => enlarged(image, scale)), seconds: 1, usage: null };
    },
  });
  const { id, source } = projectWithView();
  core.updateProject(id, { budgetUsd });
  const result = await projectTools(id, new AbortController().signal).render_view.handler({
    source, view_notes: "", style_references: [], samples: [], fix: undefined, label: "Street side",
  }, undefined);
  const text = result.content.map((part: { type: string; text?: string }) => (part.type === "text" ? part.text ?? "" : "")).join("\n");
  assert.notEqual(result.isError, true, text);
  return { text, calls };
}

test("when both attempts are detected, the tool result says that the camera moved twice, and by how much", async () => {
  const { text, calls } = await toldAfter(1.17, 1.25);
  assert.equal(calls, 2);
  assert.match(text, /camera moved twice/i);
  const about = text.split("\n").filter((line) => /camera/i.test(line)).join("\n");
  assert.match(about, /\d\s?%/, `the size of the change: ${about}`);
});

test("when the retry came out right, the tool result is the second attempt's and does not say that the camera moved twice", async () => {
  const { text, calls } = await toldAfter(1.17, 1);
  assert.equal(calls, 2);
  assert.match(text, /attempt 2 of this view/);
  assert.doesNotMatch(text, /moved twice/i);
});

test("regression guard: a render that passes is made once, and the tool result does not say that the camera moved", async () => {
  const { text, calls } = await toldAfter(1);
  assert.equal(calls, 1);
  assert.match(text, /attempt 1 of this view/);
  assert.doesNotMatch(text, /camera moved/i);
});

test("when the budget prevents the retry, the tool result says that the camera moved and that no second attempt was made", async () => {
  const { text, calls } = await toldWithBudget(0.06, 1.17, 1); // one render fits, a second does not
  assert.equal(calls, 1);
  assert.match(text, /camera moved/i);
  assert.doesNotMatch(text, /moved twice/i);
  const about = text.split("\n").filter((line) => /camera moved/i.test(line)).join("\n");
  // One clause that denies a second attempt, whatever its words; advice about the next call is not that.
  const clauses = about.split(/[,.;:]\s/);
  assert.ok(
    clauses.some((clause) => /second|another|again|once more|retr(y|ied)/i.test(clause) && /\b(no|not|never|without)\b|n't\b/i.test(clause)),
    `no second attempt was made: ${about}`,
  );
});

test("the project state names the newest render that was not rejected as a view's latest, and no rejected one", async () => {
  const { id, source } = projectWithView();
  for (const [relPath, rejected] of [["renders/aaaa1111.png", false], ["renders/bbbb2222.png", true]] as const) {
    core.addArtifact({ projectId: id, kind: "render", relPath, meta: { source, structure: 0.7, rejected } });
    await new Promise((done) => setTimeout(done, 5)); // a later moment for the next one, so their order is certain
  }
  const block = projectStateBlock(id);
  assert.match(block, /latest renders\/aaaa1111\.png/);
  assert.doesNotMatch(block, /bbbb2222/);
});
