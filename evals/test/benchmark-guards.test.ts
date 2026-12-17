// Issue #5 (G5 · Benchmark runner), regression guards added after GREEN for behaviour that follows from the
// issue but was not pinned at RED. The image model and the agent are stubbed; no paid call.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { NOW, STUB_WIDTH, approx, imageInfo, isRed, isolate, meanColour, readRun, repoRoot, sharp, solid, stubImageModel, tempDir } from "./helpers.ts";

isolate("renderism-benchmark-guards-");
const core = await import("@renderism/core");
const render = await import(join(repoRoot, "packages/render/src/index.ts"));
const ai = await import(join(repoRoot, "packages/ai/src/index.ts"));
const PRICE: number = ai.ESTIMATED_PRICE_USD[ai.WORKING_SIZE];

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

test("regression guard: --views sample-from-above alone renders the hero first for its reference crops, and the estimate counts both renders", async () => {
  const { loadBenchmark, parseRunArgs, estimateCost } = await runner();
  const views = loadBenchmark();
  const hero = views.find((v: any) => v.id === "sample-street-side");
  const above = views.find((v: any) => v.id === "sample-from-above");
  approx(estimateCost(parseRunArgs(["--views", "sample-from-above"])), 2 * PRICE, "the view from above with its hero");

  const { generate, calls } = stubImageModel((call) => solid(call, call.texts.join("\n").includes(hero.brief.viewNotes) ? "#ff0000" : "#0000ff"));
  await run(["--views", "sample-from-above", "--yes"], { generate });
  assert.equal(calls.length, 2, "the hero and the view from above");
  assert.ok(calls[0]!.texts.join("\n").includes(hero.brief.viewNotes), "the hero is rendered first");
  let red = 0;
  for (const image of calls[1]!.images.slice(1)) if (isRed(await meanColour(Buffer.from(image.data, "base64")))) red++;
  assert.equal(red, above.brief.crops.length, "the reference crops of the view from above are cut from this run's hero render");
});

test("regression guard: in agent mode, run.json holds the request of each chosen render as it was sent to the image model", async () => {
  const { generate, calls } = stubImageModel((call) => solid(call, "#00a000"));
  const scene = "AGENT SCENE: a two-storey building in warm beige render with slim silver window frames.";
  const notes = (file: string) => `AGENT VIEW NOTES for ${file}: keep the camera exactly as in the source.`;
  // Stands in for the agent: writes a brief, renders each view through the app's render job, and chooses the render.
  const runAgent = async (projectId: string) => {
    render.registerRenderJobs({ generate });
    core.updateProject(projectId, { briefScene: scene, briefLook: "Overcast, soft light." });
    for (const input of core.listInputs(projectId).filter((i) => i.kind === "snapshot")) {
      const result = await render.renderView(projectId, { source: input.relPath, viewNotes: notes(input.filename) });
      render.setFinalRender(projectId, result.relPath, "");
    }
    render.registerRenderJobs();
  };
  const { dir } = await run(["--agent", "--views", "sample-street-side,sample-from-above", "--yes"], { runAgent });
  assert.equal(calls.length, 2);

  const runJson = readRun(dir);
  for (const [id, file] of [["sample-street-side", "street-side.jpg"], ["sample-from-above", "from-above.jpg"]]) {
    const entry = runJson.views.find((v: any) => v.id === id);
    assert.ok(entry, `run.json has no view ${id}`);
    const call = calls.find((c) => c.texts.join("\n").includes(notes(file!)));
    assert.ok(call, `${id} was not rendered`);
    const recorded = strings(entry);
    for (const text of call.texts) {
      assert.ok(recorded.some((s) => s.includes(text)), `${id}: run.json lacks text that was sent: "${text.slice(0, 60)}…"`);
    }
  }
});

test("regression guard: an agent render that is not at working size is refused", async () => {
  const runAgent = async (projectId: string) => {
    core.ensureProjectDirs(projectId);
    for (const input of core.listInputs(projectId).filter((i) => i.kind === "snapshot")) {
      const source = await imageInfo(core.resolveInProject(projectId, input.relPath));
      const height = Math.round((STUB_WIDTH * source.height) / source.width);
      const relPath = `renders/${input.id.slice(0, 6)}big.png`;
      await sharp({ create: { width: STUB_WIDTH, height, channels: 3, background: "#00a000" } }).png().toFile(core.resolveInProject(projectId, relPath));
      core.addArtifact({ projectId, kind: "render", relPath, meta: { source: input.relPath, size: "4K", width: STUB_WIDTH, height, structure: 0.8, seconds: 30, final: true } });
    }
  };
  await assert.rejects(run(["--agent", "--views", "sample-street-side,sample-from-above", "--yes"], { runAgent }), /4K/);
});
