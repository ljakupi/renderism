// Issue #5 (G5 · Benchmark runner): the owner's views. They are listed in evals/local/benchmark.json with
// briefs under evals/local/briefs/, read alongside the committed list, and a run that includes any of them
// writes under evals/local/results/ so that no image of a real design enters git.
// The real evals/local is never touched: RENDERISM_EVALS_LOCAL points at a temporary folder that stands in for
// it, holding a copy of the sample building under another name. The image model is stubbed; no paid call.
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { NOW, evalsDir, isolate, readRun, solid, stubImageModel, tempDir } from "./helpers.ts";

isolate("renderism-benchmark-local-");
const local = tempDir("renderism-evals-local-");
process.env.RENDERISM_EVALS_LOCAL = local;

const OWNER_SCENE = "OWNER SCENE: a two-storey house in pale lime render with a dark zinc roof and oak window frames.";
const OWNER_LOOK = "OWNER LOOK: late afternoon, low sun from the left, soft shadows, natural colours.";
const STREET_NOTES = "OWNER STREET NOTES: eye level from the street; the boundary wall runs across the foreground.";
const ABOVE_NOTES = "OWNER ABOVE NOTES: seen from above; the wing lies to the right of the main volume.";
const CROPS = [
  { box: [0, 0.4, 0.5, 1], what: "boundary wall in grey brick with a flat coping, lower left of this frame" },
  { box: [0.5, 0.2, 1, 0.8], what: "pale lime render of the main volume with oak window frames, right of this frame" },
];

cpSync(join(evalsDir, "fixtures", "sample-building"), join(local, "owner-house"), { recursive: true });
mkdirSync(join(local, "briefs"));
writeFileSync(join(local, "briefs", "owner-house-exterior.json"), JSON.stringify({
  scene: OWNER_SCENE,
  look: OWNER_LOOK,
  views: {
    "owner-street": { viewNotes: STREET_NOTES, crops: [] },
    "owner-above": { viewNotes: ABOVE_NOTES, crops: CROPS },
  },
}, null, 2));
writeFileSync(join(local, "benchmark.json"), JSON.stringify({
  views: [
    { id: "owner-street", fixture: "owner-house", source: "views/street-side.jpg", kind: "exterior", hero: true, brief: "owner-house-exterior.json" },
    { id: "owner-above", fixture: "owner-house", source: "views/from-above.jpg", kind: "exterior", hero: false, brief: "owner-house-exterior.json" },
  ],
}, null, 2));

await import("@renderism/core");
const runner = () => import("../run.ts");

/** Runs with the committed results folder (evals/results) replaced by `resultsDir`. */
async function run(argv: string[], resultsDir: string) {
  const { parseRunArgs, runBenchmark } = await runner();
  const { generate, calls } = stubImageModel((call) => solid(call, "#808080"));
  const result = await runBenchmark(parseRunArgs(argv), {
    generate, resultsDir, now: NOW, log: () => {}, confirm: async () => { throw new Error("asked about the cost although --yes was given"); },
  });
  return { result, calls };
}

const isEmpty = (dir: string) => !existsSync(dir) || readdirSync(dir).length === 0;
const localResults = resolve(local, "results");

test("local list: the owner's views in evals/local/benchmark.json are read alongside the committed views, with their briefs from evals/local/briefs", async () => {
  const { loadBenchmark, parseRunArgs } = await runner();
  const views = loadBenchmark();
  const ids = views.map((v: { id: string }) => v.id);
  for (const id of ["sample-street-side", "sample-from-above", "owner-street", "owner-above"]) assert.ok(ids.includes(id), `${id} is missing from ${ids.join(", ")}`);
  const street = views.find((v: { id: string }) => v.id === "owner-street");
  const above = views.find((v: { id: string }) => v.id === "owner-above");
  assert.equal(street.hero, true);
  assert.equal(above.hero, false);
  assert.equal(above.fixture, "owner-house");
  assert.equal(above.source, "views/from-above.jpg");
  assert.equal(above.brief.scene, OWNER_SCENE);
  assert.equal(above.brief.look, OWNER_LOOK);
  assert.equal(above.brief.viewNotes, ABOVE_NOTES);
  assert.deepEqual(above.brief.crops.map((c: { box: number[] }) => c.box), CROPS.map((c) => c.box));
  assert.deepEqual(street.brief.crops, []);

  assert.deepEqual([...parseRunArgs([]).views].sort(), [...ids].sort(), "by default a run takes the views of both lists");
  assert.deepEqual(parseRunArgs(["--views", "owner-above"]).views, ["owner-above"]);
});

test("local results: a run of the owner's views writes to evals/local/results/<date>-<label>/, not under evals/results", async () => {
  const committed = tempDir("renderism-results-");
  const { result, calls } = await run(["--views", "owner-street,owner-above", "--label", "owners", "--yes"], committed);
  assert.equal(calls.length, 2);
  assert.equal(dirname(result.dir), localResults);
  assert.equal(basename(result.dir), "2026-12-12-owners");
  const runJson = readRun(result.dir);
  for (const id of ["owner-street", "owner-above"]) {
    assert.equal(runJson.views.find((v: { id: string }) => v.id === id)?.renders?.length, 1, `${id}: one render`);
  }
  assert.ok(isEmpty(committed), "something of the owner's views was written under evals/results");
});

test("local results: a run that mixes a sample view with one of the owner's views also writes under evals/local/results, and nothing under evals/results", async () => {
  const committed = tempDir("renderism-results-");
  const { result, calls } = await run(["--views", "sample-street-side,owner-street", "--label", "mixed", "--yes"], committed);
  assert.equal(calls.length, 2);
  assert.equal(dirname(result.dir), localResults);
  assert.equal(basename(result.dir), "2026-12-12-mixed");
  assert.ok(isEmpty(committed), "a run with one of the owner's views wrote under evals/results");
});

test("local results: a dry run of one of the owner's views is kept under evals/local/results too", async () => {
  const committed = tempDir("renderism-results-");
  const { result, calls } = await run(["--dry", "--views", "owner-above", "--label", "owners-dry"], committed);
  assert.equal(calls.length, 0);
  assert.equal(dirname(result.dir), localResults);
  assert.ok(readRun(result.dir).views.some((v: { id: string; request: string }) => v.id === "owner-above" && v.request.includes(ABOVE_NOTES)));
  assert.ok(isEmpty(committed), "a dry run of the owner's view wrote under evals/results");
});

test("regression guard: a run of the sample views only still writes under evals/results, and nothing under evals/local/results", async () => {
  const committed = tempDir("renderism-results-");
  const before = existsSync(localResults) ? readdirSync(localResults).sort() : [];
  const { result } = await run(["--views", "sample-street-side,sample-from-above", "--label", "samples", "--yes"], committed);
  assert.equal(dirname(result.dir), resolve(committed));
  const after = existsSync(localResults) ? readdirSync(localResults).sort() : [];
  assert.deepEqual(after, before);
});
