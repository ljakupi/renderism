// Issue #56: the pure module that decides the phases of a project screen, the phase a project opens
// in, the tools of each phase and the text of the running indicator (apps/web/lib/phases.ts).
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Job, JobStatus } from "@renderism/core";

const dir = mkdtempSync(join(tmpdir(), "renderism-phases-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("@renderism/core");
// Loaded per test, so that while the module is missing each test fails on its own instead of the file not loading.
const phases = import("../lib/phases.ts");
phases.catch(() => {});
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
const PHASE_KEYS = ["model", "look", "render", "deliver"] as const;

/** The parts of a project's state the opening phase is worked out from, read back as the page reads them. */
function stateOf(projectId: string) {
  return { project: core.requireProject(projectId), inputs: core.listInputs(projectId), artifacts: core.listArtifacts(projectId) };
}
const emptyProject = () => core.createProject({ title: "Nothing added" }).id;
function projectWithViews() {
  const id = core.createProject({ title: "Views only" }).id;
  core.saveInput(id, { filename: "street-side.jpg", mime: "image/jpeg", bytes: JPEG, kind: "snapshot" });
  core.saveInput(id, { filename: "from-above.jpg", mime: "image/jpeg", bytes: JPEG, kind: "snapshot" });
  return id;
}

// ---------------------------------------------------------------------------------------------
// Criterion: the phases are Model, Look, Render and Deliver, in that order, and nothing else.
// ---------------------------------------------------------------------------------------------

test("phases: the phases are Model, Look, Render and Deliver, in that order, and nothing else", async () => {
  const { PHASES } = await phases;
  assert.deepEqual(PHASES.map((phase) => phase.label), ["Model", "Look", "Render", "Deliver"]);
});

test("phases: each phase has the key the address uses (?phase=look)", async () => {
  const { PHASES } = await phases;
  assert.deepEqual(PHASES.map((phase) => phase.key), [...PHASE_KEYS]);
});

// ---------------------------------------------------------------------------------------------
// Criterion: the phase a project opens in, and the address winning when it names one of the four.
// ---------------------------------------------------------------------------------------------

test("opening phase: a project with nothing added opens in Model", async () => {
  const { openingPhase } = await phases;
  assert.equal(openingPhase(stateOf(emptyProject())), "model");
});

test("opening phase: a project with views but no brief and no renders opens in Look", async () => {
  const { openingPhase } = await phases;
  assert.equal(openingPhase(stateOf(projectWithViews())), "look");
});

test("opening phase: a project with views and a brief, but no renders, opens in Render", async () => {
  const { openingPhase } = await phases;
  const id = projectWithViews();
  core.updateProject(id, { briefScene: "A brick house on a quiet street.", briefLook: "Soft overcast daylight." });
  assert.equal(openingPhase(stateOf(id)), "render");
});

test("opening phase: a project with at least one render, and no brief, opens in Render", async () => {
  const { openingPhase } = await phases;
  const id = projectWithViews();
  const [view] = core.listInputs(id);
  core.addArtifact({ projectId: id, kind: "render", relPath: "renders/street-side-1.png", meta: { source: view!.relPath } });
  assert.equal(core.requireProject(id).briefScene, "", "the project has no brief");
  assert.equal(openingPhase(stateOf(id)), "render");
});

test("opening phase: a phase named in the address wins when it is one of the four", async () => {
  const { openingPhase } = await phases;
  const empty = stateOf(emptyProject());
  const rendered = projectWithViews();
  const [view] = core.listInputs(rendered);
  core.addArtifact({ projectId: rendered, kind: "render", relPath: "renders/a.png", meta: { source: view!.relPath } });
  for (const key of PHASE_KEYS) {
    assert.equal(openingPhase(empty, key), key, `?phase=${key} on a project with nothing added`);
    assert.equal(openingPhase(stateOf(rendered), key), key, `?phase=${key} on a project with renders`);
  }
});

test("opening phase: any other value in the address falls back to the phase the project would open in", async () => {
  const { openingPhase } = await phases;
  const empty = stateOf(emptyProject());
  const withViews = stateOf(projectWithViews());
  for (const value of ["video", "tour", "upload", "renders", "", " look", "__proto__", "constructor", "toString", null, undefined]) {
    assert.equal(openingPhase(empty, value), "model", `?phase=${String(value)} on a project with nothing added`);
    assert.equal(openingPhase(withViews, value), "look", `?phase=${String(value)} on a project with views`);
  }
});

// ---------------------------------------------------------------------------------------------
// Criterion: no phase lists a tool that has no working action; every tool has a name and a
// single-key shortcut, and no two tools of a phase share a key.
// ---------------------------------------------------------------------------------------------

test("tools: every tool of every phase, and the assistant's button, has a name and a single-key shortcut", async () => {
  const { ASSISTANT_TOOL, phaseTools } = await phases;
  for (const tool of [...PHASE_KEYS.flatMap((phase) => phaseTools(phase)), ASSISTANT_TOOL]) {
    assert.equal(typeof tool.name, "string");
    assert.ok(tool.name.trim().length > 0, `a tool without a name: ${JSON.stringify(tool)}`);
    assert.equal(typeof tool.shortcut, "string");
    assert.equal(tool.shortcut.length, 1, `"${tool.name}" has the shortcut "${tool.shortcut}", which is not a single key`);
    assert.match(tool.shortcut, /^\S$/, `"${tool.name}" has a blank shortcut`);
  }
});

test("tools: no two tools of a phase share a key, the assistant's button (at the foot of every rail) included", async () => {
  const { ASSISTANT_TOOL, phaseTools } = await phases;
  for (const phase of PHASE_KEYS) {
    const tools = [...phaseTools(phase), ASSISTANT_TOOL];
    const keys = tools.map((tool) => tool.shortcut.toLowerCase());
    assert.equal(new Set(keys).size, keys.length, `${phase}: ${tools.map((t) => `${t.name} (${t.shortcut})`).join(", ")}`);
  }
});

test("tools: no phase lists a tool that has no working action yet (marking a region, zooming, approving)", async () => {
  const { phaseTools } = await phases;
  // Marking a region arrives with #42 and approving with #41; nothing in the app zooms today.
  for (const phase of PHASE_KEYS) {
    const names = phaseTools(phase).map((tool) => tool.name);
    assert.deepEqual(names.filter((name) => /\bmark\b|zoom|approv/i.test(name)), [], `${phase} lists tools that do nothing yet`);
  }
});

test("tools: no tool's name assumes a project has outside views, or inside ones (CLAUDE.md rule 9)", async () => {
  const { ASSISTANT_TOOL, phaseTools } = await phases;
  const names = [...PHASE_KEYS.flatMap((phase) => phaseTools(phase)), ASSISTANT_TOOL].map((tool) => tool.name);
  assert.deepEqual(names.filter((name) => /outside|inside|exterior|interior/i.test(name)), []);
});

// ---------------------------------------------------------------------------------------------
// Criterion: the running indicator's text for 0 running and 0 waiting is nothing; for one job
// running out of two it is "Rendering 1 of 2"; failed jobs are listed with their reason and never
// counted as running.
// ---------------------------------------------------------------------------------------------

/** The moment the screen was opened, in these tests. */
const OPENED = 1_800_000_000_000;
let jobCount = 0;
function job(status: JobStatus, fields: Partial<Job> = {}): Job {
  jobCount += 1;
  const finished = status === "succeeded" || status === "failed" || status === "canceled";
  return {
    id: `job-${jobCount}`, projectId: "project-1", type: "render.view", status, progress: status === "running" ? 0.4 : 0,
    message: "", payload: { source: `inputs/view-${jobCount}.jpg`, label: `View ${jobCount}` }, result: null, error: null,
    createdAt: OPENED + jobCount, startedAt: status === "queued" ? null : OPENED + jobCount, finishedAt: finished ? OPENED + 1_000 + jobCount : null,
    ...fields,
  };
}

test("running indicator: with nothing running and nothing waiting, its text is nothing", async () => {
  const { runningIndicator } = await phases;
  assert.ok(!runningIndicator([], OPENED).text, "no jobs at all");
  const finished = [job("succeeded"), job("canceled"), job("succeeded")];
  const indicator = runningIndicator(finished, OPENED);
  assert.ok(!indicator.text, `only finished jobs, but the text is ${JSON.stringify(indicator.text)}`);
  assert.deepEqual(indicator.running, []);
  assert.deepEqual(indicator.waiting, []);
});

test('running indicator: with one render running and one waiting, its text is "Rendering 1 of 2"', async () => {
  const { runningIndicator } = await phases;
  const running = job("running");
  const waiting = job("queued");
  const indicator = runningIndicator([waiting, running], OPENED);
  assert.equal(indicator.text, "Rendering 1 of 2");
  assert.deepEqual(indicator.running.map((j) => j.id), [running.id]);
  assert.deepEqual(indicator.waiting.map((j) => j.id), [waiting.id]);
});

test("running indicator: a failed render is listed with its reason and never counted as running", async () => {
  const { runningIndicator } = await phases;
  const running = job("running");
  const waiting = job("queued");
  const failed = job("failed", { error: "The view could not be read. Export it as JPEG or PNG and add it again." });
  const indicator = runningIndicator([failed, waiting, running], OPENED);
  assert.equal(indicator.text, "Rendering 1 of 2", "the failed render is not counted");
  assert.deepEqual(indicator.running.map((j) => j.id), [running.id]);
  assert.deepEqual(indicator.waiting.map((j) => j.id), [waiting.id]);
  assert.deepEqual(indicator.failed.map((f) => f.job.id), [failed.id]);
  assert.equal(typeof indicator.failed[0]!.reason, "string");
  assert.ok(indicator.failed[0]!.reason.trim().length > 0, "the failure has a reason");
});

test("running indicator: failures alone are listed, and the text stays nothing", async () => {
  const { runningIndicator } = await phases;
  const failed = job("failed", { error: "The image model did not answer. Try again in a minute." });
  const indicator = runningIndicator([failed, job("succeeded")], OPENED);
  assert.ok(!indicator.text, `nothing runs, but the text is ${JSON.stringify(indicator.text)}`);
  assert.deepEqual(indicator.failed.map((f) => f.job.id), [failed.id]);
});

test("running indicator: a failure without a stored error still has a reason in words", async () => {
  const { runningIndicator } = await phases;
  const failed = job("failed", { error: null });
  const [listed] = runningIndicator([failed, job("running")], OPENED).failed;
  assert.equal(listed?.job.id, failed.id);
  assert.ok(listed!.reason.trim().length > 0, "the failure has a reason");
});

test("running indicator: only failures since the screen was opened are listed", async () => {
  const { runningIndicator } = await phases;
  const before = job("failed", { error: "Old failure.", finishedAt: OPENED - 60_000 });
  const since = job("failed", { error: "New failure.", finishedAt: OPENED + 60_000 });
  const indicator = runningIndicator([since, before, job("running")], OPENED);
  assert.deepEqual(indicator.failed.map((f) => f.job.id), [since.id]);
});

// Criterion: "a failed render is listed in it with a sentence a person can act on" (scope: "each
// failure with its reason in plain words"; CLAUDE.md rule 8). Jobs store the program's own error
// text; these are ones the render and job code can store today.
const TECHNICAL_ERRORS = [
  "Input file contains unsupported image format",
  "inputs/1a2b3c4d-street-side.jpg is not an image in inputs/, renders/, previews/ or panoramas/",
  "inputs/1a2b3c4d-street-side.jpg does not exist in this project",
  "renders/1a2b3c4d-street-side-1.png is not a render of this project",
  'no handler registered for job type "render.view"',
];
/** Words and shapes that belong to the program, not to an architect. */
const INTERNAL = /inputs\/|renders\/|previews\/|panoramas\/|\b[0-9a-f]{8}-|handler|job type|render\.view|input file|unsupported image format/i;
const SENTENCE = /^[A-Z][\s\S]*[.!?]$/;

test("running indicator: a failure's reason is a sentence in plain words, never the program's own message", async () => {
  const { runningIndicator } = await phases;
  for (const error of TECHNICAL_ERRORS) {
    const [listed] = runningIndicator([job("failed", { error })], OPENED).failed;
    assert.ok(listed, `the failure "${error}" is listed`);
    assert.notEqual(listed.reason, error, `"${error}" is shown as the program wrote it`);
    assert.doesNotMatch(listed.reason, INTERNAL, `the reason for "${error}" uses the program's words: "${listed.reason}"`);
    assert.match(listed.reason, SENTENCE, `the reason for "${error}" is not a sentence: "${listed.reason}"`);
  }
});

test("running indicator: a render stopped by a restart of the app says what to do, not only what happened", async () => {
  const { runningIndicator } = await phases;
  const error = "Interrupted: the app was restarted.";
  const [listed] = runningIndicator([job("failed", { error })], OPENED).failed;
  assert.ok(listed, "the failure is listed");
  assert.notEqual(listed.reason, error, "the stored note is shown as it is, with nothing to act on");
  assert.match(listed.reason, SENTENCE);
});

test("regression guard: running indicator: a reason already written for people is kept, not replaced by a general one", async () => {
  const { runningIndicator } = await phases;
  const written = [
    "This step is estimated at $0.04 but only $0.01 of the $25.00 project budget is left.",
    'The reference crop "brick of the garden wall" is only 60x40 px, too small to carry a material or an object. Choose a larger box (at least 100 px on each side; the render is 1426 px wide).',
  ];
  for (const error of written) {
    const [listed] = runningIndicator([job("failed", { error })], OPENED).failed;
    assert.ok(listed?.reason.includes(error), `the reason "${error}" became "${listed?.reason}"`);
  }
});
