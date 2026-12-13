// Issue #59: the Render phase's "All views" grid. Each view's tile says where that view stands, and
// the filters above the grid count the views in each state. Both are decided by pure functions in
// apps/web/lib/render-states.ts, so they are tested here without a browser:
//
//   viewRenderState(view: InputFile, artifacts: readonly Artifact[], jobs: readonly Job[]): RenderState
//
//     `artifacts` and `jobs` are the project's lists as the page holds them (newest first, every
//     view mixed together); the function picks the renders (kind "render", meta.source = the view's
//     relPath) and the render jobs (type "render.view", payload.source = the view's relPath) that
//     belong to `view`. The result always has `key` and `label`:
//       { key: "not-rendered", label: "Not rendered" }
//       { key: "rendering",    label: "Rendering" }
//       { key: "rendered",     label: "Rendered", version: n, versions: m }
//           n is the place of the chosen version (the one marked final, else the newest) among the
//           view's renders, oldest first, counted from 1; m is how many renders the view has.
//       { key: "failed",       label: "Failed", reason: string }
//           reason is the failure in plain words, as failureReason() in lib/phases.ts gives it.
//
//   renderFilters(states: readonly RenderState[]): Array<{ key: "all" | RenderState["key"]; label: string; count: number }>
//
//     "All" first (key "all") with the number of views, then one filter per state that at least
//     one view is in, with its label and count. A state no view is in has no filter.
//
// Also here: the Render tools in the rail (lib/phases.ts) that work in "All views".
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Artifact, InputFile, Job, JobStatus } from "@renderism/core";

const dir = mkdtempSync(join(tmpdir(), "renderism-render-states-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("@renderism/core");
// Loaded per test, so that while the module is missing each test fails on its own instead of the file not loading.
const states = import("../lib/render-states.ts");
states.catch(() => {});
const phases = import("../lib/phases.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);

/** A project with three views, saved as the upload route saves them. */
function threeViews(): [InputFile, InputFile, InputFile] {
  const id = core.createProject({ title: "Three views" }).id;
  const add = (filename: string) => core.saveInput(id, { filename, mime: "image/jpeg", bytes: JPEG, kind: "snapshot", size: { width: 1480, height: 740 } });
  return [add("street-side.jpg"), add("from-above.jpg"), add("garden-side.jpg")];
}

// Every record gets its own moment, later than the one made before it.
let clock = 1_800_000_000_000;
const tick = () => (clock += 1_000);

function render(view: InputFile, meta: Record<string, unknown> = {}): Artifact {
  const at = tick();
  return {
    id: `render-${at}`, projectId: view.projectId, kind: "render", relPath: `renders/${at}-view.png`, label: "",
    meta: { source: view.relPath, width: 1426, height: 713, web: `renders/${at}-view.web.jpg`, ...meta }, jobId: null, createdAt: at,
  };
}

function job(view: InputFile, status: JobStatus, fields: Partial<Job> = {}): Job {
  const at = tick();
  const finished = status === "succeeded" || status === "failed" || status === "canceled";
  return {
    id: `job-${at}`, projectId: view.projectId, type: "render.view", status,
    progress: status === "running" ? 0.4 : status === "succeeded" ? 1 : 0, message: "",
    payload: { source: view.relPath, label: view.filename.replace(/\.jpg$/, "") }, result: null,
    error: status === "failed" ? "Input buffer contains unsupported image format" : null,
    createdAt: at, startedAt: status === "queued" ? null : at, finishedAt: finished ? at + 500 : null, ...fields,
  };
}

/** The order the page holds its lists in: newest first. */
const newestFirst = <T extends { createdAt: number }>(items: T[]): T[] => [...items].sort((a, b) => b.createdAt - a.createdAt);

// ---------------------------------------------------------------------------------------------
// Criterion: no renders and no job is "Not rendered".
// ---------------------------------------------------------------------------------------------

test('view state: a view with no renders and no job is "Not rendered"', async () => {
  const { viewRenderState } = await states;
  const [street] = threeViews();
  assert.deepEqual(viewRenderState(street, [], []), { key: "not-rendered", label: "Not rendered" });
});

test('view state: renders and jobs of other views do not count; the view is still "Not rendered"', async () => {
  const { viewRenderState } = await states;
  const [street, above, garden] = threeViews();
  const artifacts = newestFirst([render(above), render(above), render(garden)]);
  const jobs = newestFirst([job(above, "succeeded"), job(garden, "failed"), job(above, "running")]);
  assert.deepEqual(viewRenderState(street, artifacts, jobs), { key: "not-rendered", label: "Not rendered" });
});

test('view state: a view with no renders whose latest render was stopped (canceled) is "Not rendered"', async () => {
  const { viewRenderState } = await states;
  const [street] = threeViews();
  const jobs = newestFirst([job(street, "failed"), job(street, "canceled")]);
  assert.deepEqual(viewRenderState(street, [], jobs), { key: "not-rendered", label: "Not rendered" });
});

// ---------------------------------------------------------------------------------------------
// Criterion: a running or waiting job is "Rendering" even when older renders exist.
// ---------------------------------------------------------------------------------------------

test('view state: a view whose render is running is "Rendering"', async () => {
  const { viewRenderState } = await states;
  const [street] = threeViews();
  const state = viewRenderState(street, [], [job(street, "running")]);
  assert.equal(state.key, "rendering");
  assert.equal(state.label, "Rendering");
});

test('view state: a view whose render is waiting its turn is "Rendering", even when older renders exist', async () => {
  const { viewRenderState } = await states;
  const [street] = threeViews();
  const artifacts = newestFirst([render(street), render(street)]);
  const jobs = newestFirst([job(street, "succeeded"), job(street, "succeeded"), job(street, "queued")]);
  const state = viewRenderState(street, artifacts, jobs);
  assert.equal(state.key, "rendering");
  assert.equal(state.label, "Rendering");
});

test('view state: a view whose render is running is "Rendering", even when older renders exist', async () => {
  const { viewRenderState } = await states;
  const [street] = threeViews();
  const artifacts = newestFirst([render(street, { final: true }), render(street)]);
  const state = viewRenderState(street, artifacts, newestFirst([job(street, "succeeded"), job(street, "running")]));
  assert.equal(state.key, "rendering");
});

test('view state: a render started again after a failed one is "Rendering", not "Failed"', async () => {
  const { viewRenderState } = await states;
  const [street] = threeViews();
  const state = viewRenderState(street, [], newestFirst([job(street, "failed"), job(street, "queued")]));
  assert.equal(state.key, "rendering");
});

test('view state: another view\'s running render does not make this view "Rendering"', async () => {
  const { viewRenderState } = await states;
  const [street, above] = threeViews();
  const artifacts = [render(street)];
  const state = viewRenderState(street, artifacts, newestFirst([job(street, "succeeded"), job(above, "running"), job(above, "queued")]));
  assert.equal(state.key, "rendered");
});

test('view state: making the 4K version of a view\'s render does not make the view "Rendering"', async () => {
  const { viewRenderState } = await states;
  const [street] = threeViews();
  const only = render(street);
  const upscale = job(street, "running", { type: "render.upscale", payload: { render: only.relPath } });
  const state = viewRenderState(street, [only], newestFirst([job(street, "succeeded"), upscale]));
  assert.deepEqual(state, { key: "rendered", label: "Rendered", version: 1, versions: 1 });
});

// ---------------------------------------------------------------------------------------------
// Criterion: a failed latest job with no newer render is "Failed" with its reason.
// ---------------------------------------------------------------------------------------------

test('view state: a view whose only render failed is "Failed", with the reason in plain words', async () => {
  const { viewRenderState } = await states;
  const { failureReason } = await phases;
  const [street] = threeViews();
  const failed = job(street, "failed", { error: "Input buffer contains unsupported image format" });
  const state = viewRenderState(street, [], [failed]);
  assert.deepEqual(state, { key: "failed", label: "Failed", reason: failureReason(failed.error) });
  assert.doesNotMatch(String((state as { reason?: unknown }).reason), /unsupported image format/i, "the reason is in plain words, not the program's");
});

test('view state: a failed latest render is "Failed" even when older renders exist', async () => {
  const { viewRenderState } = await states;
  const { failureReason } = await phases;
  const [street] = threeViews();
  const artifacts = newestFirst([render(street), render(street)]);
  const reason = "The budget for this project is used up. Raise it in the project settings to render again.";
  const jobs = newestFirst([job(street, "succeeded"), job(street, "succeeded"), job(street, "failed", { error: reason })]);
  assert.deepEqual(viewRenderState(street, artifacts, jobs), { key: "failed", label: "Failed", reason: failureReason(reason) });
});

test('view state: a failed render that gave no reason is "Failed" with a reason that says what to do', async () => {
  const { viewRenderState } = await states;
  const { failureReason } = await phases;
  const [street] = threeViews();
  const state = viewRenderState(street, [], [job(street, "failed", { error: null })]);
  assert.deepEqual(state, { key: "failed", label: "Failed", reason: failureReason(null) });
});

test('view state: a failed render followed by a newer render is "Rendered", not "Failed"', async () => {
  const { viewRenderState } = await states;
  const [street] = threeViews();
  const failed = job(street, "failed");
  // The newer render was added without a job the page holds (the seed script adds renders this way).
  const newer = render(street);
  assert.deepEqual(viewRenderState(street, [newer], [failed]), { key: "rendered", label: "Rendered", version: 1, versions: 1 });
});

test('view state: a failed render followed by a successful one is "Rendered", counting both versions', async () => {
  const { viewRenderState } = await states;
  const [street] = threeViews();
  const first = render(street);
  const failed = job(street, "failed");
  const succeeded = job(street, "succeeded");
  const second = render(street);
  const state = viewRenderState(street, newestFirst([first, second]), newestFirst([failed, succeeded]));
  assert.deepEqual(state, { key: "rendered", label: "Rendered", version: 2, versions: 2 });
});

test("view state: another view's failed render does not make this view \"Failed\"", async () => {
  const { viewRenderState } = await states;
  const [street, above] = threeViews();
  const state = viewRenderState(street, [render(street)], newestFirst([job(street, "succeeded"), job(above, "failed")]));
  assert.equal(state.key, "rendered");
});

// ---------------------------------------------------------------------------------------------
// Criterion: otherwise "Rendered" with n and m.
// ---------------------------------------------------------------------------------------------

test('view state: a view with one render is "Rendered", version 1 of 1', async () => {
  const { viewRenderState } = await states;
  const [street] = threeViews();
  assert.deepEqual(viewRenderState(street, [render(street)], []), { key: "rendered", label: "Rendered", version: 1, versions: 1 });
});

test("view state: with three renders and none chosen, the newest is the chosen one: version 3 of 3", async () => {
  const { viewRenderState } = await states;
  const [street] = threeViews();
  const artifacts = newestFirst([render(street), render(street), render(street)]);
  const jobs = newestFirst([job(street, "succeeded"), job(street, "succeeded"), job(street, "succeeded")]);
  assert.deepEqual(viewRenderState(street, artifacts, jobs), { key: "rendered", label: "Rendered", version: 3, versions: 3 });
});

test("view state: with three renders and the second one chosen, it is version 2 of 3", async () => {
  const { viewRenderState } = await states;
  const [street] = threeViews();
  const artifacts = newestFirst([render(street), render(street, { final: true }), render(street)]);
  assert.deepEqual(viewRenderState(street, artifacts, []), { key: "rendered", label: "Rendered", version: 2, versions: 3 });
});

test("view state: with the first of two renders chosen, it is version 1 of 2", async () => {
  const { viewRenderState } = await states;
  const [street] = threeViews();
  const artifacts = newestFirst([render(street, { final: true }), render(street)]);
  assert.deepEqual(viewRenderState(street, artifacts, []), { key: "rendered", label: "Rendered", version: 1, versions: 2 });
});

test("view state: only the view's own renders are counted in n and m", async () => {
  const { viewRenderState } = await states;
  const [street, above, garden] = threeViews();
  const artifacts = newestFirst([render(above), render(street), render(above), render(garden), render(street), render(above)]);
  assert.deepEqual(viewRenderState(street, artifacts, []), { key: "rendered", label: "Rendered", version: 2, versions: 2 });
  assert.deepEqual(viewRenderState(above, artifacts, []), { key: "rendered", label: "Rendered", version: 3, versions: 3 });
  assert.deepEqual(viewRenderState(garden, artifacts, []), { key: "rendered", label: "Rendered", version: 1, versions: 1 });
});

test('view state: a view with renders whose latest render was stopped (canceled) is "Rendered"', async () => {
  const { viewRenderState } = await states;
  const [street] = threeViews();
  const only = render(street);
  const jobs = newestFirst([job(street, "succeeded"), job(street, "canceled")]);
  assert.deepEqual(viewRenderState(street, [only], jobs), { key: "rendered", label: "Rendered", version: 1, versions: 1 });
});

// ---------------------------------------------------------------------------------------------
// Criterion: the filters are only states with at least one view, each with its count, "All"
// first with the total.
// ---------------------------------------------------------------------------------------------

/** Four views: two rendered, one failed, one not rendered; their states as the page works them out. */
async function mixedStates() {
  const { viewRenderState } = await states;
  const [street, above, garden] = threeViews();
  const extra = core.saveInput(street.projectId, { filename: "courtyard.jpg", mime: "image/jpeg", bytes: JPEG, kind: "snapshot" });
  const artifacts = newestFirst([render(street), render(above), render(above)]);
  const jobs = newestFirst([job(street, "succeeded"), job(above, "succeeded"), job(above, "succeeded"), job(garden, "failed")]);
  return [street, above, garden, extra].map((view) => viewRenderState(view, artifacts, jobs));
}

test('filters: "All" comes first, with the number of views', async () => {
  const { renderFilters } = await states;
  const filters = renderFilters(await mixedStates());
  assert.deepEqual(filters[0], { key: "all", label: "All", count: 4 });
});

test("filters: one filter per state that has at least one view, each with its count; a state with no views has no filter", async () => {
  const { renderFilters } = await states;
  const mixed = await mixedStates();
  assert.deepEqual(mixed.map((state) => state.key), ["rendered", "rendered", "failed", "not-rendered"], "the fixture: two rendered, one failed, one not rendered");
  const byKey = (a: { key: string }, b: { key: string }) => a.key.localeCompare(b.key);
  assert.deepEqual(renderFilters(mixed).slice(1).sort(byKey), [
    { key: "failed", label: "Failed", count: 1 },
    { key: "not-rendered", label: "Not rendered", count: 1 },
    { key: "rendered", label: "Rendered", count: 2 },
  ]);
  assert.ok(!renderFilters(mixed).some((filter) => filter.key === "rendering"), "no view is rendering, so there is no Rendering filter");
});

test('filters: when every view is in one state there are two filters, "All" and that state, with the same count', async () => {
  const { renderFilters, viewRenderState } = await states;
  const [street, above, garden] = threeViews();
  const jobs = newestFirst([job(street, "running"), job(above, "queued"), job(garden, "queued")]);
  const all = [street, above, garden].map((view) => viewRenderState(view, [], jobs));
  assert.deepEqual(renderFilters(all), [
    { key: "all", label: "All", count: 3 },
    { key: "rendering", label: "Rendering", count: 3 },
  ]);
});

// ---------------------------------------------------------------------------------------------
// Scope: the Render tools in the rail that work in "All views" are select and download.
// ---------------------------------------------------------------------------------------------

test("rail: the Render phase has the Select tool and a Download tool", async () => {
  const { phaseTools } = await phases;
  const names = phaseTools("render").map((tool) => tool.name);
  assert.ok(names.includes("Select"), `Render tools: ${names.join(", ")}`);
  assert.equal(names.filter((name) => /^download\b/i.test(name)).length, 1, `Render tools: ${names.join(", ")}`);
});

// ---------------------------------------------------------------------------------------------
// Scope: a view being rendered shows "the time left when it is known".
//
//   timeLeft(job: Pick<Job, "status" | "progress" | "startedAt">, now: number): string | null
//
// null while the time left is not known; otherwise a short phrase in plain words that says how
// long the render still needs ("about 30 s left"). What can be pinned from the issue: unknown
// without a start time, before any progress, while waiting and once done; a figure close to what
// the progress so far implies (at the rate it has run), and less time left for a render further on.
// ---------------------------------------------------------------------------------------------

const NOW = 1_900_000_000_000;
const runningFor = (seconds: number, progress: number, fields: Partial<Job> = {}) => ({ status: "running" as JobStatus, progress, startedAt: NOW - seconds * 1_000, ...fields });

/** The seconds a "time left" phrase stands for, read from its figure and unit ("about 30 s left", "about 3 min left"). */
function secondsIn(phrase: string): number {
  const match = /(\d+(?:\.\d+)?)\s*(s|secs?|seconds?|min|mins|minutes?)\b/i.exec(phrase);
  assert.ok(match, `"${phrase}" gives no figure with a unit`);
  return Number(match[1]) * (/^m/i.test(match[2]!) ? 60 : 1);
}

test("time left: unknown while the render waits its turn", async () => {
  const { timeLeft } = await states;
  assert.equal(timeLeft({ status: "queued", progress: 0, startedAt: null }, NOW), null);
});

test("time left: unknown when the running render has no start time", async () => {
  const { timeLeft } = await states;
  assert.equal(timeLeft({ status: "running", progress: 0.5, startedAt: null }, NOW), null);
});

test("time left: unknown before the render has made any progress", async () => {
  const { timeLeft } = await states;
  assert.equal(timeLeft(runningFor(10, 0), NOW), null);
});

test("time left: none once the render is done, failed or stopped", async () => {
  const { timeLeft } = await states;
  for (const status of ["succeeded", "failed", "canceled"] as const) {
    assert.equal(timeLeft(runningFor(30, status === "succeeded" ? 1 : 0.5, { status }), NOW), null, status);
  }
});

test("time left: halfway after 30 seconds, about 30 seconds are left", async () => {
  const { timeLeft } = await states;
  const phrase = timeLeft(runningFor(30, 0.5), NOW);
  assert.equal(typeof phrase, "string");
  assert.match(phrase!, /\bleft\b/i, `"${phrase}" says it is the time left`);
  const seconds = secondsIn(phrase!);
  assert.ok(seconds >= 20 && seconds <= 45, `"${phrase}" for a render halfway after 30 s`);
});

test("time left: halfway after three minutes, about three minutes are left, said in minutes", async () => {
  const { timeLeft } = await states;
  const phrase = timeLeft(runningFor(180, 0.5), NOW);
  assert.match(phrase ?? "", /\bmin/i, `"${phrase}" for three minutes`);
  const seconds = secondsIn(phrase!);
  assert.ok(seconds >= 120 && seconds <= 240, `"${phrase}" for a render halfway after 180 s`);
});

test("time left: a render further on, after the same time, has less time left", async () => {
  const { timeLeft } = await states;
  const half = secondsIn(timeLeft(runningFor(60, 0.5), NOW) ?? "");
  const most = secondsIn(timeLeft(runningFor(60, 0.8), NOW) ?? "");
  assert.ok(most < half, `at 80 %: ${most} s, at 50 %: ${half} s`);
});

test("time left: the phrase is plain words for architects, with no decimals and no internal names", async () => {
  const { timeLeft } = await states;
  for (const [seconds, progress] of [[30, 0.5], [180, 0.5], [45, 0.75]] as const) {
    const phrase = timeLeft(runningFor(seconds, progress), NOW) ?? "";
    assert.doesNotMatch(phrase, /\d\.\d|eta|job|NaN|Infinity|-\d/i, `"${phrase}"`);
  }
});

// ---------------------------------------------------------------------------------------------
// Added after review: the page keeps only the newest jobs (keepJobs in lib/render-states.ts, used
// by the store and the state the page first receives). A view whose latest render failed must
// still say so however many newer jobs other views have.
//
//   keepJobs(jobs: Job[]): Job[]   jobs newest first, as the page holds them
// ---------------------------------------------------------------------------------------------

test('kept jobs: a view whose latest render failed is still "Failed" after 35 newer render jobs of other views', async () => {
  const { keepJobs, viewRenderState } = await states;
  const { failureReason } = await phases;
  const [street, above, garden] = threeViews();
  const failed = job(street, "failed", { error: "Input buffer contains unsupported image format" });
  const newer = Array.from({ length: 35 }, (_, index) => job(index % 2 ? above : garden, "succeeded"));
  const kept = keepJobs(newestFirst([failed, ...newer]));
  assert.ok(kept.some((j) => j.id === failed.id), "the failed render is kept");
  assert.deepEqual(viewRenderState(street, [], kept), { key: "failed", label: "Failed", reason: failureReason(failed.error) });
});

test('kept jobs: a view whose latest render failed after an older version is still "Failed", not that old version, after 35 newer jobs of other kinds', async () => {
  const { keepJobs, viewRenderState } = await states;
  const [street, above] = threeViews();
  const old = render(street);
  const failed = job(street, "failed");
  const newer = Array.from({ length: 35 }, (_, index) =>
    index % 2 ? job(above, "succeeded", { type: "blender.preview", payload: {} }) : job(above, "succeeded"));
  const state = viewRenderState(street, [old], keepJobs(newestFirst([failed, ...newer])));
  assert.equal(state.key, "failed");
});

test("kept jobs: a view's running render is kept however many newer jobs there are", async () => {
  const { keepJobs, viewRenderState } = await states;
  const [street, above] = threeViews();
  const running = job(street, "running");
  const newer = Array.from({ length: 35 }, () => job(above, "succeeded"));
  assert.equal(viewRenderState(street, [render(street)], keepJobs(newestFirst([running, ...newer]))).key, "rendering");
});
