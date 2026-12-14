// Issue #86 (W18 · One view follows a new render). When a new render of the view arrives while One
// view is open, the screen follows it only if the user was looking at the chosen version and the
// new render becomes the chosen one; a user deliberately looking at another version stays there.
// The decision is a pure function in apps/web/lib/render-states.ts, tested here without a browser
// (the flow itself is in e2e/follow-new-render.spec.ts):
//
//   followNewRender(shown: number | null, before: ViewRenders, after: ViewRenders): number | null
//
//     `shown` is the version named in the address (counted from 1; null: the chosen one, as
//     shownRender() reads it). `before` and `after` are viewRenders() of the same view before and
//     after the page's records changed. The result is the version (counted from 1) the screen and
//     the address move to, or null when they stay where they are.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Artifact } from "@renderism/core";

// Loaded per test, so that while the export is missing each test fails on its own.
const states = import("../lib/render-states.ts");
states.catch(() => {});

const VIEW = { relPath: "inputs/street-side.jpg" };

// Every render gets its own moment, later than the one made before it.
let clock = 1_800_000_000_000;
function render(meta: Record<string, unknown> = {}): Artifact {
  const at = (clock += 1_000);
  return {
    id: `render-${at}`, projectId: "project", kind: "render", relPath: `renders/${at}-street-side.png`, label: "",
    meta: { source: VIEW.relPath, width: 1376, height: 768, ...meta }, createdAt: at,
  } as unknown as Artifact;
}
/** The same render with other meta, as the page holds it after an update of that record. */
const withMeta = (artifact: Artifact, meta: Record<string, unknown>): Artifact => ({ ...artifact, meta: { ...artifact.meta, ...meta } });

async function decide(shown: number | null, before: Artifact[], after: Artifact[]) {
  const { followNewRender, viewRenders } = await states;
  assert.equal(typeof followNewRender, "function", "lib/render-states.ts exports followNewRender");
  return followNewRender(shown, viewRenders(VIEW, before), viewRenders(VIEW, after));
}

test("looking at the chosen version, named in the address, a new render that becomes the chosen one moves the screen to it", async () => {
  const [v1, v2, v3] = [render(), render(), render()];
  assert.equal(await decide(2, [v1, v2], [v1, v2, v3]), 3);
});

test("looking at the chosen version with no version in the address, a new render that becomes the chosen one moves the address to it", async () => {
  const [v1, v2, v3] = [render(), render(), render()];
  assert.equal(await decide(null, [v1, v2], [v1, v2, v3]), 3);
});

test("looking at the chosen version, marked final, a new render the assistant marks as chosen moves the screen to it", async () => {
  const [v1, v2, v3] = [render({ final: true }), render(), render({ final: true })];
  assert.equal(await decide(1, [v1, v2], [withMeta(v1, { final: false }), v2, v3]), 3);
});

test("looking at the chosen version, two new renders arriving together move the screen to the one that is chosen", async () => {
  const [v1, v2, v3, v4] = [render(), render(), render(), render()];
  assert.equal(await decide(2, [v1, v2], [v1, v2, v3, v4]), 4);
});

test("looking at an older version, a new render leaves the screen and the address on it", async () => {
  const [v1, v2, v3] = [render(), render(), render()];
  assert.equal(await decide(1, [v1, v2], [v1, v2, v3]), null);
});

test("looking at a newer version that is not the chosen one, a new render leaves the screen on it", async () => {
  const [v1, v2, v3] = [render({ final: true }), render(), render({ final: true })];
  assert.equal(await decide(2, [v1, v2], [withMeta(v1, { final: false }), v2, v3]), null);
});

test("looking at the chosen version, a new render that does not become the chosen one leaves the screen where it is", async () => {
  const [v1, v2, v3] = [render({ final: true }), render(), render()];
  assert.equal(await decide(1, [v1, v2], [v1, v2, v3]), null);
});

test("another existing version becoming the chosen one (no new render) does not move the screen", async () => {
  const [v1, v2] = [render({ final: true }), render()];
  assert.equal(await decide(1, [v1, v2], [withMeta(v1, { final: false }), withMeta(v2, { final: true })]), null);
});

test("a change to the renders that adds none (a 4K file made) does not move the screen", async () => {
  const [v1, v2] = [render(), render()];
  assert.equal(await decide(2, [v1, v2], [v1, withMeta(v2, { hires: { relPath: "renders/v2.4k.png", width: 5504, height: 3072 } })]), null);
  assert.equal(await decide(null, [v1, v2], [v1, v2]), null);
});
