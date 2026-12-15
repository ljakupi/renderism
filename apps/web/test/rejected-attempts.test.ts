// Issue #22 (C2 · Automatic retry when the camera moved), the app's side: an attempt whose camera
// moved is stored with meta.rejected = true and stays out of the gallery unless the user asks to see
// it. Decided by pure functions in apps/web/lib/render-states.ts:
//
//   viewRenders(view, artifacts) keeps numbering every render of the view, oldest first, rejected
//     ones included (so a version keeps its number, its address and its file name whether rejected
//     ones are shown or not), but `chosen` is never a rejected one unless the user chose it (marked
//     final): the one marked final, else the newest that was not rejected, else null.
//   galleryVersions(renders, showRejected): { render, version }[]
//     The versions the gallery lists, oldest first, with their numbers: without the rejected ones,
//     or all of them when the user asked. A version marked final is always listed.
//   viewRenderState, renderCoverage, followNewRender: a rejected attempt does not count as a render
//     of the view, and the screen does not follow one.
//   cameraNote(render): string | null
//     The sentence for the user on a render whose stored check (meta.camera) says the camera moved,
//     with the size of the change in whole percent; null for any other render.
//
// Deliver offers the groups of groupRenders(artifacts, inputs) in apps/web/components/renders.tsx: a
// view with only rejected attempts has none, and `chosen` is never a rejected one.
import "./support/route-loader.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Artifact, Job } from "@renderism/core";

// Loaded per test, so that while an export is missing each test fails on its own.
const states = import("../lib/render-states.ts");
states.catch(() => {});

// Node does not load a .tsx file by itself. renders.tsx holds types but no JSX, so it runs as TypeScript.
registerHooks({
  load: (url, context, nextLoad) =>
    url.endsWith("/components/renders.tsx") ? { format: "module-typescript", source: readFileSync(fileURLToPath(url), "utf8"), shortCircuit: true } : nextLoad(url, context),
});

const VIEW = { relPath: "inputs/street-side.jpg" };

// Every record gets its own moment, later than the one made before it.
let clock = 1_800_000_000_000;
const tick = () => (clock += 1_000);
function render(meta: Record<string, unknown> = {}): Artifact {
  const at = tick();
  return {
    id: `render-${at}`, projectId: "project", kind: "render", relPath: `renders/${at}.png`, label: "",
    meta: { source: VIEW.relPath, width: 1426, height: 713, ...meta }, jobId: null, createdAt: at,
  };
}
const rejected = () => render({ rejected: true });
function failedJob(): Job {
  const at = tick();
  return {
    id: `job-${at}`, projectId: "project", type: "render.view", status: "failed", progress: 0.5, message: "",
    payload: { source: VIEW.relPath }, result: null, error: "the image model is busy", createdAt: at, startedAt: at, finishedAt: at + 60_000,
  } as Job;
}

test("rejected attempts do not appear in the gallery by default, and the others keep their version numbers", async () => {
  const { galleryVersions, viewRenders } = await states;
  const [v1, v2, v3] = [rejected(), render(), render()];
  const { renders, chosen, version } = viewRenders(VIEW, [v3, v2, v1]);
  assert.deepEqual(galleryVersions(renders, false), [{ render: v2, version: 2 }, { render: v3, version: 3 }]);
  assert.equal(chosen?.id, v3.id);
  assert.equal(version, 3);
});

test("rejected attempts appear in the gallery, in their place, when the user asks to see them", async () => {
  const { galleryVersions, viewRenders } = await states;
  const [v1, v2, v3] = [render(), rejected(), render()];
  const { renders } = viewRenders(VIEW, [v3, v2, v1]);
  assert.deepEqual(galleryVersions(renders, true), [{ render: v1, version: 1 }, { render: v2, version: 2 }, { render: v3, version: 3 }]);
});

test("a rejected attempt the user chose all the same is the chosen version and is always listed", async () => {
  const { galleryVersions, viewRenders } = await states;
  const [v1, v2] = [render({ rejected: true, final: true }), render()];
  const { renders, chosen } = viewRenders(VIEW, [v2, v1]);
  assert.equal(chosen?.id, v1.id);
  assert.deepEqual(galleryVersions(renders, false).map((entry) => entry.version), [1, 2]);
});

test("a rejected attempt newer than a good render (its retry failed) does not become the chosen version", async () => {
  const { viewRenders } = await states;
  const [v1, v2] = [render(), rejected()];
  const { chosen, version } = viewRenders(VIEW, [v2, v1]);
  assert.equal(chosen?.id, v1.id);
  assert.equal(version, 1);
});

test("a view with only a rejected attempt has no chosen version, is failed when its retry failed, and does not count as rendered", async () => {
  const { renderCoverage, viewRenderState, viewRenders } = await states;
  const job = failedJob();
  const attempt = rejected(); // stored while the job ran, so after the job was created
  assert.equal(viewRenders(VIEW, [attempt]).chosen, null);
  assert.equal(viewRenderState(VIEW, [attempt], [job]).key, "failed");
  assert.deepEqual(renderCoverage([VIEW], [attempt]), { rendered: 0, total: 1 });
});

test("a view with an earlier render whose latest job ended with a rejected attempt and a failed retry is failed", async () => {
  const { viewRenderState } = await states;
  const earlier = render();
  const job = failedJob();
  assert.equal(viewRenderState(VIEW, [rejected(), earlier], [job]).key, "failed");
});

test("One view does not follow a rejected attempt, and follows the retry that comes after it", async () => {
  const { followNewRender, viewRenders } = await states;
  const [v1, v2, v3] = [render(), rejected(), render()];
  assert.equal(followNewRender(1, viewRenders(VIEW, [v1]), viewRenders(VIEW, [v2, v1])), null);
  assert.equal(followNewRender(1, viewRenders(VIEW, [v2, v1]), viewRenders(VIEW, [v3, v2, v1])), 3);
});

test("a render whose camera moved gets a note with the size of the change; any other render gets none", async () => {
  const { cameraNote } = await states;
  const noteOf = (camera?: Record<string, unknown>) => cameraNote(render(camera ? { camera } : {}));
  const larger = noteOf({ moved: true, scale: 1.17, shiftX: 0, shiftY: 0 });
  const smaller = noteOf({ moved: true, scale: 0.83, shiftX: 0, shiftY: 0 });
  assert.match(larger ?? "", /\b17\s?%/);
  assert.match(smaller ?? "", /\b17\s?%/);
  assert.notEqual(larger, smaller, "larger and smaller are told apart");
  assert.match(noteOf({ moved: true, scale: 1, shiftX: -0.1, shiftY: 0 }) ?? "", /\b10\s?%/);
  assert.equal(noteOf({ moved: false, scale: 1.02, shiftX: 0.03, shiftY: 0 }), null);
  assert.equal(noteOf(), null, "a render made before the check existed");
});

test("Deliver does not offer a view that has only rejected attempts, and offers the others by a render that was not rejected", async () => {
  const { groupRenders } = await import("../components/renders.tsx");
  const other = { source: "inputs/from-above.jpg" };
  const [good, newerRejected, onlyRejected] = [render(), rejected(), render({ ...other, rejected: true })];
  const groups = groupRenders([onlyRejected, newerRejected, good], []);
  assert.deepEqual(groups.map((group) => [group.source, group.chosen.id]), [[VIEW.relPath, good.id]]);
});
