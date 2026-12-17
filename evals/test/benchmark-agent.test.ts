// Issue #5 (G5 · Benchmark runner), agent mode after the owner's decisions of 2026-12-13:
// - the agent always gets the whole fixture; --views only chooses which of its renders are reported, and the
//   estimate counts every view of the fixture at the rate of about $1.20 per agent run on two views;
// - the runner answers the agent's approval requests itself, so a run never waits forever;
// - the request recorded for a render is the one actually sent, stored when the render is made.
// The agent and the image model are free stand-ins. The owner's folder is a temporary stand-in for evals/local.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { NOW, STUB_WIDTH, approx, imageInfo, isolate, ownerFolder, readIndex, readRun, repoRoot, sharp, solid, stubImageModel, tempDir } from "./helpers.ts";

isolate("renderism-benchmark-agent-");
const local = tempDir("renderism-evals-local-");
process.env.RENDERISM_EVALS_LOCAL = local;
ownerFolder(local, { extraViews: true }); // owner-house has four views; two of them are in the owner's list

const core = await import("@renderism/core");
const render = await import(join(repoRoot, "packages/render/src/index.ts"));
const ai = await import(join(repoRoot, "packages/ai/src/index.ts"));
const runner = () => import("../run.ts");

async function run(argv: string[], deps: Record<string, unknown>) {
  const { parseRunArgs, runBenchmark } = await runner();
  return runBenchmark(parseRunArgs(argv), {
    log: () => {}, confirm: async () => { throw new Error("asked about the cost although --yes was given"); }, now: NOW, resultsDir: tempDir("renderism-results-"), ...deps,
  });
}

/** Every string inside a JSON value. */
const strings = (value: unknown): string[] =>
  typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];

/** A stand-in agent turn that chooses one flat render per snapshot of the project. */
async function chooseARenderPerView(projectId: string, meta: Record<string, unknown> = {}) {
  core.ensureProjectDirs(projectId);
  for (const input of core.listInputs(projectId).filter((i) => i.kind === "snapshot")) {
    const source = await imageInfo(core.resolveInProject(projectId, input.relPath));
    const height = Math.round((STUB_WIDTH * source.height) / source.width);
    const relPath = `renders/${input.id.slice(0, 8)}.png`;
    await sharp({ create: { width: STUB_WIDTH, height, channels: 3, background: "#00a000" } }).png().toFile(core.resolveInProject(projectId, relPath));
    core.addArtifact({ projectId, kind: "render", relPath, meta: { source: input.relPath, size: ai.WORKING_SIZE, width: STUB_WIDTH, height, structure: 0.7, seconds: 20, final: true, ...meta } });
  }
}

test("--agent: the agent's project has every view of the fixture, and only the chosen views are reported", async () => {
  const seen: string[][] = [];
  const runAgent = async (projectId: string) => {
    seen.push(core.listInputs(projectId).filter((i) => i.kind === "snapshot").map((i) => i.filename).sort());
    await chooseARenderPerView(projectId);
  };
  const { dir } = await run(["--agent", "--views", "owner-street", "--yes"], { runAgent });
  assert.deepEqual(seen, [["courtyard.jpg", "from-above.jpg", "garden-side.jpg", "street-side.jpg"]], "the agent did not get the whole fixture");
  const runJson = readRun(dir);
  assert.deepEqual(runJson.views.map((v: { id: string }) => v.id), ["owner-street"]);
  assert.equal(runJson.views[0].renders.length, 1);
});

// Issue #112: the agent's notes on what a check found are kept one by one in meta.notes, beside the caveats.
test("--agent: every note of the agent on its chosen render is recorded, the caveats and the notes on what the check found", async () => {
  const notes = ["The round window is missing.", "The railing has one bar more."];
  const runAgent = (projectId: string) => chooseARenderPerView(projectId, { caveats: "The sky is invented.", notes: notes.map((note, i) => ({ finding: `finding-${i}`, note })) });
  const { dir } = await run(["--agent", "--views", "owner-street", "--yes"], { runAgent });
  const recorded = strings(readRun(dir).views[0].renders).join("\n");
  for (const text of ["The sky is invented.", ...notes]) {
    assert.ok(recorded.includes(text), `run.json: ${text}`);
    assert.ok(readIndex(dir).includes(text), `index.html: ${text}`);
  }
});

test("cost estimate: an agent run counts every view of the fixture, at about $1.20 per two views", async () => {
  const { parseRunArgs, estimateCost } = await runner();
  const twoViews = estimateCost(parseRunArgs(["--agent", "--views", "sample-street-side"]));
  assert.ok(twoViews >= 1.2 && twoViews <= 1.3, `an agent run on the two-view sample building, one view chosen, estimated at $${twoViews}`);
  approx(estimateCost(parseRunArgs(["--agent", "--views", "sample-street-side,sample-from-above"])), twoViews, "the same fixture, both views chosen");
  const fourViews = estimateCost(parseRunArgs(["--agent", "--views", "owner-street"]));
  approx(fourViews, 2 * twoViews, "an agent run on a four-view fixture");
  approx(estimateCost(parseRunArgs(["--agent", "--views", "owner-street,owner-above"])), fourViews, "the four-view fixture, two views chosen");
});

test("--agent: the runner answers the agent's approval requests, so the run does not wait", async () => {
  const answers: string[] = [];
  const runAgent = async (projectId: string) => {
    const approval = core.createApproval({ projectId, title: "Approve the look of the hero view before the other views?" });
    // A run that nobody answers would wait forever; the stand-in gives up after a few seconds instead.
    const answered = await core.waitForApproval(approval.id, AbortSignal.timeout(5000));
    answers.push(answered.status);
    await chooseARenderPerView(projectId);
  };
  const { dir } = await run(["--agent", "--views", "sample-street-side,sample-from-above", "--yes"], { runAgent });
  assert.deepEqual(answers, ["approved"]);
  assert.equal(readRun(dir).views.filter((v: { renders: unknown[] }) => v.renders.length === 1).length, 2);
});

test("--agent: the request recorded for a render is the one sent when it was made, not rebuilt from the brief after the run", async () => {
  const { generate, calls } = stubImageModel((call) => solid(call, "#00a000"));
  const before = "SCENE AT RENDER TIME: light render walls, dark window frames, a low boundary wall.";
  const after = "SCENE CHANGED AFTER THE RENDER: red brick walls and white window frames.";
  // Stands in for the agent: renders each view through the app's render job, chooses it, then rewrites the brief.
  const runAgent = async (projectId: string) => {
    render.registerRenderJobs({ generate });
    core.updateProject(projectId, { briefScene: before, briefLook: "Soft overcast daylight." });
    for (const input of core.listInputs(projectId).filter((i) => i.kind === "snapshot")) {
      const result = await render.renderView(projectId, { source: input.relPath, viewNotes: `Notes for ${input.filename}.` });
      render.setFinalRender(projectId, result.relPath, "");
    }
    core.updateProject(projectId, { briefScene: after });
    render.registerRenderJobs();
  };
  const { dir } = await run(["--agent", "--views", "sample-street-side,sample-from-above", "--yes"], { runAgent });
  assert.equal(calls.length, 2);
  const runJson = readRun(dir);
  for (const [id, file] of [["sample-street-side", "street-side.jpg"], ["sample-from-above", "from-above.jpg"]] as const) {
    const recorded = strings(runJson.views.find((v: { id: string }) => v.id === id));
    const call = calls.find((c) => c.texts.join("\n").includes(`Notes for ${file}.`));
    assert.ok(call, `${id} was not rendered`);
    for (const text of call.texts) assert.ok(recorded.some((s) => s.includes(text)), `${id}: run.json lacks text that was sent: "${text.slice(0, 60)}…"`);
    assert.ok(!recorded.some((s) => s.includes(after)), `${id}: run.json holds the brief as it was after the render`);
  }
});
