// Issue #5 (G5 · Benchmark runner): options, cost estimate, the question before spending, the run
// folder, repeats, the dry run and agent mode. The image model and the agent are stubbed.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { test } from "node:test";
import {
  NOW, STUB_WIDTH, approx, copyOfSource, evalsDir, headCommit, imageFromSrc, imageInfo, imgSrcs, isGreen, isRed, isolate,
  meanColour, readIndex, readRun, repoRoot, sharp, snapshot, solid, stubImageModel, tempDir,
} from "./helpers.ts";

isolate("renderism-benchmark-");
const core = await import("@renderism/core");
// Loaded through its path: @renderism/render is not a dependency of the evals package yet (the issue adds it).
const { ESTIMATED_PRICE_USD, IMAGE_MODEL, WORKING_SIZE } = await import(join(repoRoot, "packages/render/src/index.ts"));
const PRICE: number = ESTIMATED_PRICE_USD[WORKING_SIZE];

const runner = () => import("../run.ts");

type View = { id: string; fixture: string; source: string; kind: string; hero: boolean; brief: { scene: string; look: string; viewNotes: string; crops: { box: number[]; what: string }[] } };
async function sampleViews(): Promise<{ hero: View; above: View }> {
  const views: View[] = (await runner()).loadBenchmark();
  const hero = views.find((v) => v.id === "sample-street-side");
  const above = views.find((v) => v.id === "sample-from-above");
  assert.ok(hero && above, `benchmark views: ${views.map((v) => v.id).join(", ")}`);
  return { hero, above };
}

/** Runs the benchmark with the given command-line arguments and stubbed boundaries. */
async function run(argv: string[], deps: Record<string, unknown> = {}) {
  const { parseRunArgs, runBenchmark } = await runner();
  const resultsDir = (deps.resultsDir as string | undefined) ?? tempDir("renderism-results-");
  const lines: string[] = [];
  const result = await runBenchmark(parseRunArgs(argv), {
    log: (line: string) => lines.push(String(line)),
    confirm: async () => { throw new Error("asked about the cost although --yes was given"); },
    now: NOW,
    ...deps,
    resultsDir,
  });
  return { result, resultsDir, lines };
}

const viewIn = (runJson: any, id: string) => {
  const view = runJson.views?.find((v: any) => v.id === id);
  assert.ok(view, `run.json has no view "${id}": ${JSON.stringify(runJson.views?.map((v: any) => v.id))}`);
  return view;
};
const callFor = (calls: { texts: string[] }[], view: View) => calls.filter((c) => c.texts.join("\n").includes(view.brief.viewNotes));
const totalSpent = () => core.listProjects().reduce((sum, p) => sum + core.costSummary(p.id).spentUsd, 0);

// ---------------------------------------------------------------- options

test("options: with no arguments, render mode for every benchmark view, one repeat, no dry run, and the cost question is asked", async () => {
  const { parseRunArgs, loadBenchmark } = await runner();
  const options = parseRunArgs([]);
  assert.equal(options.agent, false);
  assert.equal(options.repeat, 1);
  assert.equal(options.dry, false);
  assert.equal(options.yes, false);
  assert.deepEqual([...options.views].sort(), loadBenchmark().map((v: View) => v.id).sort());
  assert.equal(typeof options.label, "string");
  assert.match(options.label, /^[A-Za-z0-9][A-Za-z0-9._-]*$/);
});

test("options: --views, --label, --repeat, --dry, --yes and --agent are read", async () => {
  const { parseRunArgs } = await runner();
  const options = parseRunArgs(["--views", "sample-street-side,sample-from-above", "--label", "try", "--repeat", "3", "--dry", "--yes", "--agent"]);
  assert.deepEqual([...options.views].sort(), ["sample-from-above", "sample-street-side"]);
  assert.equal(options.label, "try");
  assert.equal(options.repeat, 3);
  assert.equal(options.dry, true);
  assert.equal(options.yes, true);
  assert.equal(options.agent, true);
  assert.deepEqual(parseRunArgs(["--views", "sample-from-above"]).views, ["sample-from-above"]);
});

test("options: an unknown view is refused, naming it and the views that exist", async () => {
  const { parseRunArgs } = await runner();
  assert.throws(() => parseRunArgs(["--views", "sample-street-side,sample-nowhere"]), (error: Error) =>
    /sample-nowhere/.test(error.message) && /sample-street-side/.test(error.message) && /sample-from-above/.test(error.message));
});

test("options: --repeat must be a whole number of at least 1", async () => {
  const { parseRunArgs } = await runner();
  for (const bad of ["0", "-1", "2.5", "three", ""]) {
    assert.throws(() => parseRunArgs(["--repeat", bad]), /repeat/, `--repeat ${JSON.stringify(bad)}`);
  }
  assert.throws(() => parseRunArgs(["--repeat"]), /repeat/);
  assert.equal(parseRunArgs(["--repeat", "1"]).repeat, 1);
});

test("options: a label that is not a plain folder name is refused", async () => {
  const { parseRunArgs } = await runner();
  for (const bad of ["../escape", "a/b", "a\\b", "", ".."]) {
    assert.throws(() => parseRunArgs(["--label", bad]), /label/i, `--label ${JSON.stringify(bad)}`);
  }
  assert.throws(() => parseRunArgs(["--label"]), /label/i);
  assert.equal(parseRunArgs(["--label", "nano-v2_b.1"]).label, "nano-v2_b.1");
});

test("options: an unknown option or a missing value is refused", async () => {
  const { parseRunArgs } = await runner();
  assert.throws(() => parseRunArgs(["--fast"]), /--fast/);
  assert.throws(() => parseRunArgs(["--views"]), /views/);
  assert.throws(() => parseRunArgs(["--views", "--dry"]), /views/);
});

// ---------------------------------------------------------------- the benchmark set

test("benchmark: the sample building's street-side view (hero) and view from above are exterior views of the sample-building fixture, with a frozen brief", async () => {
  const { hero, above } = await sampleViews();
  for (const view of [hero, above]) {
    assert.equal(view.fixture, "sample-building");
    assert.equal(view.kind, "exterior");
    assert.ok(existsSync(join(evalsDir, "fixtures", view.fixture, view.source)), `${view.id}: missing source ${view.source}`);
    assert.ok(view.brief.scene.length >= 100 && view.brief.look.length >= 50 && view.brief.viewNotes.length >= 50, `${view.id}: brief is empty`);
  }
  assert.equal(hero.source, "views/street-side.jpg");
  assert.equal(above.source, "views/from-above.jpg");
  assert.equal(hero.hero, true);
  assert.equal(above.hero, false);
  // One building, one brief: scene and look are shared by every view of the group.
  assert.equal(above.brief.scene, hero.brief.scene);
  assert.equal(above.brief.look, hero.brief.look);
  assert.notEqual(above.brief.viewNotes, hero.brief.viewNotes);
  assert.deepEqual(hero.brief.crops, []);
  // The view from above takes reference crops from the hero render. Each box is a valid fraction box, large enough
  // for the render job's 100 px minimum on a working-size render (about 700 px tall): at least 0.15 on each side.
  assert.ok(above.brief.crops.length >= 1, "the view from above takes no reference crops");
  for (const { box, what } of above.brief.crops) {
    assert.equal(box.length, 4);
    const [left, top, right, bottom] = box as [number, number, number, number];
    assert.ok([left, top, right, bottom].every((v) => v >= 0 && v <= 1), `box ${JSON.stringify(box)} is not in fractions`);
    assert.ok(right - left >= 0.15 && bottom - top >= 0.15, `box ${JSON.stringify(box)} is too small to cut a usable crop`);
    assert.ok(what.length > 10, "a crop says what it shows");
  }
});

test("benchmark: the committed list and briefs are the benchmark's own and do not point at the calibration folder", () => {
  const briefsDir = join(evalsDir, "briefs");
  assert.ok(existsSync(briefsDir), "evals/briefs/ is missing");
  const files = readdirSync(briefsDir, { recursive: true, withFileTypes: true }).filter((d) => d.isFile());
  assert.ok(files.length > 0, "evals/briefs/ is empty");
  for (const [name, text] of [["evals/benchmark.json", readFileSync(join(evalsDir, "benchmark.json"), "utf8")] as const, ...files.map((f) => [f.name, readFileSync(join(f.parentPath, f.name), "utf8")] as const)]) {
    assert.ok(!/calibration/i.test(text), `${name} refers to evals/calibration`);
  }
});

// ---------------------------------------------------------------- cost estimate

test("cost estimate: render mode is the number of renders times the working-size price", async () => {
  const { parseRunArgs, estimateCost } = await runner();
  approx(estimateCost(parseRunArgs(["--views", "sample-street-side,sample-from-above"])), 2 * PRICE, "two views");
  approx(estimateCost(parseRunArgs(["--views", "sample-street-side,sample-from-above", "--repeat", "3"])), 6 * PRICE, "two views, three repeats");
  approx(estimateCost(parseRunArgs(["--views", "sample-street-side"])), PRICE, "one view");
});

test("cost estimate: agent mode adds about $1.20 per agent run on two views", async () => {
  const { parseRunArgs, estimateCost } = await runner();
  const once = estimateCost(parseRunArgs(["--agent", "--views", "sample-street-side,sample-from-above"]));
  assert.ok(once >= 1.2 && once <= 1.3, `one agent run on two views estimated at $${once}`);
  approx(estimateCost(parseRunArgs(["--agent", "--views", "sample-street-side,sample-from-above", "--repeat", "3"])), 3 * once, "three agent runs");
});

// ---------------------------------------------------------------- asking before spending

test("cost question: the estimated cost is printed and nothing is rendered without a yes", async () => {
  const { generate, calls } = stubImageModel((call) => solid(call, "#808080"));
  const questions: string[] = [];
  const { lines } = await run(["--views", "sample-street-side,sample-from-above", "--label", "try"], {
    generate,
    confirm: async (question: string) => { questions.push(question); return false; },
  });
  assert.equal(questions.length, 1, "asked once");
  const estimate = `$${(2 * PRICE).toFixed(2)}`;
  assert.ok([...lines, ...questions].join("\n").includes(estimate), `the estimate of two renders, ${estimate}, is shown`);
  assert.equal(calls.length, 0, "no render without a yes");
});

test("cost question: a yes starts the renders, and only after the question", async () => {
  const events: string[] = [];
  const { generate, calls } = stubImageModel((call) => solid(call, "#808080"), () => events.push("render"));
  await run(["--views", "sample-street-side,sample-from-above", "--label", "try"], {
    generate,
    confirm: async () => { events.push("ask"); return true; },
  });
  assert.equal(calls.length, 2);
  assert.deepEqual(events, ["ask", "render", "render"]);
});

test("cost question: --yes skips the question", async () => {
  const { generate, calls } = stubImageModel((call) => solid(call, "#808080"));
  const { result } = await run(["--views", "sample-street-side,sample-from-above", "--yes"], { generate });
  assert.equal(calls.length, 2);
  assert.ok(result.dir && existsSync(join(result.dir, "run.json")));
});

// ---------------------------------------------------------------- render mode output

test("run folder: index.html shows source and render for both views; run.json has per view the request, structure score, seconds and estimated cost, plus the git commit and the image model id", async () => {
  const { hero, above } = await sampleViews();
  // The hero render is the source itself (structure matches), the other render is flat grey (no structure).
  const { generate } = stubImageModel((call) => (call.texts.join("\n").includes(hero.brief.viewNotes) ? copyOfSource(call) : solid(call, "#808080")));
  const { result, resultsDir } = await run(["--views", "sample-street-side,sample-from-above", "--label", "try", "--yes"], { generate });

  assert.equal(dirname(result.dir), resolve(resultsDir));
  assert.equal(basename(result.dir), "2026-12-12-try");

  const runJson = readRun(result.dir);
  assert.equal(typeof runJson.commit, "string");
  assert.ok(runJson.commit.includes(headCommit().slice(0, 7)), `commit ${runJson.commit}`);
  assert.equal(runJson.imageModel, IMAGE_MODEL);
  const structures: Record<string, number> = {};
  for (const view of [hero, above]) {
    const entry = viewIn(runJson, view.id);
    assert.equal(typeof entry.request, "string");
    assert.ok(entry.request.includes(view.brief.viewNotes), `${view.id}: request lacks its view notes`);
    assert.equal(entry.renders?.length, 1, `${view.id}: one render`);
    const render = entry.renders[0];
    assert.ok(existsSync(resolve(result.dir, render.file)), `${view.id}: ${render.file} is missing`);
    assert.equal((await imageInfo(resolve(result.dir, render.file))).format, "jpeg");
    assert.equal(typeof render.structure, "number");
    structures[view.id] = render.structure;
    assert.equal(render.seconds, 12.5, `${view.id}: seconds as the render reported them`);
    approx(render.estimatedCostUsd, PRICE, `${view.id}: estimated cost`);
  }
  assert.ok(structures[hero.id]! > 0.85, `a render identical to its source scored ${structures[hero.id]}`);
  assert.ok(structures[above.id]! < structures[hero.id]! - 0.1, `a blank render scored ${structures[above.id]} against ${structures[hero.id]}`);

  const html = readIndex(result.dir);
  const srcs = imgSrcs(html);
  assert.ok(srcs.length >= 4, `index.html shows ${srcs.length} images; a source and a render per view need 4`);
  const shown = srcs.map((src) => imageFromSrc(src, result.dir));
  for (const image of shown) if (image.path) assert.ok(existsSync(image.path), `index.html points at a missing file ${image.path}`);
  for (const view of [hero, above]) {
    const file = resolve(result.dir, viewIn(runJson, view.id).renders[0].file);
    assert.ok(shown.some((image) => image.path === file), `index.html does not show the render of ${view.id}`);
  }
});

test("render mode: every render is requested at working size, and the hero view is rendered first", async () => {
  const { hero } = await sampleViews();
  const { generate, calls } = stubImageModel((call) => solid(call, "#808080"));
  await run(["--views", "sample-from-above,sample-street-side", "--yes"], { generate });
  assert.equal(calls.length, 2);
  assert.ok(calls[0]!.texts.join("\n").includes(hero.brief.viewNotes), "the first render is not the hero view");
  assert.deepEqual(calls.map((c) => c.size), [WORKING_SIZE, WORKING_SIZE]);
});

test("render mode: the other views get the brief's reference crops, cut from this run's hero render", async () => {
  const { hero, above } = await sampleViews();
  // The hero render is pure red; anything else is blue. A crop of the hero render is therefore red.
  const { generate, calls } = stubImageModel((call) => solid(call, call.texts.join("\n").includes(hero.brief.viewNotes) ? "#ff0000" : "#0000ff"));
  await run(["--views", "sample-street-side,sample-from-above", "--yes"], { generate });
  const [heroCall] = callFor(calls, hero);
  const [aboveCall] = callFor(calls, above);
  assert.ok(heroCall && aboveCall, "both views were rendered");
  const aboveText = aboveCall.texts.join("\n");
  for (const crop of above.brief.crops) assert.ok(aboveText.includes(crop.what), `the request of the view from above does not name the crop "${crop.what.slice(0, 40)}"`);
  const redImages = async (images: { data: string }[]) => {
    let count = 0;
    for (const image of images) if (isRed(await meanColour(Buffer.from(image.data, "base64")))) count++;
    return count;
  };
  assert.equal(await redImages(aboveCall.images.slice(1)), above.brief.crops.length, "reference crops cut from the hero render");
  assert.equal(await redImages(heroCall.images), 0);
});

test("render mode: the request recorded in run.json is the text sent to the image model, with the frozen brief", async () => {
  const { hero, above } = await sampleViews();
  const { generate, calls } = stubImageModel((call) => solid(call, "#808080"));
  const { result } = await run(["--views", "sample-street-side,sample-from-above", "--yes"], { generate });
  const runJson = readRun(result.dir);
  for (const view of [hero, above]) {
    const request: string = viewIn(runJson, view.id).request;
    const [call] = callFor(calls, view);
    assert.ok(call, `${view.id} was not rendered`);
    for (const text of call.texts) assert.ok(request.includes(text), `${view.id}: run.json lacks text that was sent: "${text.slice(0, 60)}…"`);
    assert.ok(request.includes(view.brief.scene) && request.includes(view.brief.look), `${view.id}: request lacks the brief`);
  }
});

test("run folder: a second run writes a second folder, and nothing from the first is changed", async () => {
  const resultsDir = tempDir("renderism-results-");
  const first = await run(["--views", "sample-street-side,sample-from-above", "--label", "try", "--yes"], { generate: stubImageModel((call) => solid(call, "#808080")).generate, resultsDir });
  const before = snapshot(first.result.dir);
  const second = await run(["--views", "sample-street-side,sample-from-above", "--label", "try", "--yes"], { generate: stubImageModel((call) => solid(call, "#406080")).generate, resultsDir });

  assert.notEqual(second.result.dir, first.result.dir);
  assert.equal(dirname(second.result.dir), resolve(resultsDir));
  assert.ok(existsSync(join(second.result.dir, "run.json")) && existsSync(join(second.result.dir, "index.html")));
  const after = snapshot(first.result.dir);
  assert.deepEqual([...after.keys()].sort(), [...before.keys()].sort(), "files were added to or removed from the first run");
  for (const [file, bytes] of before) assert.ok(bytes.equals(after.get(file)!), `${file} of the first run was changed`);
});

test("--repeat 3 yields three renders per view, kept apart in the output", async () => {
  const { hero, above } = await sampleViews();
  const { generate, calls } = stubImageModel((call) => solid(call, "#808080"));
  const { result } = await run(["--views", "sample-street-side,sample-from-above", "--repeat", "3", "--yes"], { generate });
  assert.equal(calls.length, 6);
  const runJson = readRun(result.dir);
  const files: string[] = [];
  for (const view of [hero, above]) {
    const renders = viewIn(runJson, view.id).renders;
    assert.equal(renders.length, 3, `${view.id}: three renders`);
    for (const render of renders) files.push(resolve(result.dir, render.file));
  }
  assert.equal(new Set(files).size, 6, "every render has its own file");
  for (const file of files) assert.ok(existsSync(file), `${file} is missing`);
  const shown = imgSrcs(readIndex(result.dir)).map((src) => imageFromSrc(src, result.dir).path);
  for (const file of files) assert.ok(shown.includes(file), `index.html does not show ${basename(file)}`);
});

test("no output image is wider than 1600 px", async () => {
  const { generate } = stubImageModel((call) => solid(call, "#808080")); // the stub answers 1700 px wide
  const { result } = await run(["--views", "sample-street-side,sample-from-above", "--yes"], { generate });
  const runJson = readRun(result.dir);
  const images: (string | Buffer)[] = runJson.views.flatMap((v: any) => v.renders.map((r: any) => resolve(result.dir, r.file)));
  for (const src of imgSrcs(readIndex(result.dir))) {
    const image = imageFromSrc(src, result.dir);
    images.push(image.path ?? image.bytes!);
  }
  assert.ok(images.length >= 4);
  for (const image of images) {
    const { width } = await imageInfo(image);
    assert.ok(width <= 1600, `${typeof image === "string" ? image : "an embedded image"} is ${width} px wide (stub render: ${STUB_WIDTH} px)`);
  }
});

// ---------------------------------------------------------------- dry run

test("--dry writes the request of every view and calls nothing", async () => {
  const { hero, above } = await sampleViews();
  const spent = totalSpent();
  const { generate, calls } = stubImageModel((call) => solid(call, "#808080"));
  const { result } = await run(["--dry", "--views", "sample-street-side,sample-from-above"], { generate, confirm: async () => true });
  assert.equal(calls.length, 0, "the image model was called in a dry run");
  const runJson = readRun(result.dir);
  for (const view of [hero, above]) {
    const entry = viewIn(runJson, view.id);
    assert.ok(entry.request.includes(view.brief.viewNotes) && entry.request.includes(view.brief.scene), `${view.id}: request not written`);
    assert.equal(entry.renders?.length ?? 0, 0, `${view.id}: a dry run has no renders`);
  }
  for (const crop of above.brief.crops) assert.ok(viewIn(runJson, above.id).request.includes(crop.what), "the request of the view from above names its reference crops");
  assert.equal(totalSpent(), spent, "a dry run recorded a cost");
});

test("--dry makes no paid call even without a stubbed image model or a key", async () => {
  assert.equal(process.env.GEMINI_API_KEY, undefined);
  const { result } = await run(["--dry", "--views", "sample-street-side,sample-from-above"], { confirm: async () => true });
  assert.ok(result.dir && existsSync(join(result.dir, "run.json")));
  assert.equal(readRun(result.dir).views.length, 2);
});

// ---------------------------------------------------------------- agent mode

test("--agent produces the same outputs from the renders the agent chose, and records agent cost and image cost separately", async () => {
  const caveat = (file: string) => `Caveat for ${file}: the far cypresses are a little shorter than in the source.`;
  const agentRuns: { projectId: string; message: string }[] = [];
  // Stands in for a full agent turn: three attempts per view, the middle one chosen, and the turn's costs in the ledger.
  const runAgent = async (projectId: string, message: string) => {
    agentRuns.push({ projectId, message });
    core.ensureProjectDirs(projectId);
    for (const input of core.listInputs(projectId).filter((i) => i.kind === "snapshot")) {
      const source = await imageInfo(core.resolveInProject(projectId, input.relPath));
      const height = Math.round((STUB_WIDTH * source.height) / source.width);
      for (const [attempt, colour, final] of [[1, "#ff0000", false], [2, "#00a000", true], [3, "#ff0000", false]] as const) {
        const relPath = `renders/${input.id.slice(0, 6)}a${attempt}.png`;
        const full = core.resolveInProject(projectId, relPath);
        await sharp({ create: { width: STUB_WIDTH, height, channels: 3, background: colour } }).png().toFile(full);
        const web = relPath.replace(/\.png$/, ".web.jpg");
        await sharp(full).jpeg({ quality: 90 }).toFile(core.resolveInProject(projectId, web));
        core.addArtifact({
          projectId, kind: "render", relPath, label: input.filename,
          meta: {
            source: input.relPath, attempt, size: WORKING_SIZE, width: STUB_WIDTH, height, web, structure: final ? 0.71 : 0.42,
            viewNotes: `attempt ${attempt}`, seconds: 21, final, ...(final ? { caveats: caveat(input.filename) } : {}),
          },
        });
      }
    }
    core.addCost(projectId, { provider: "anthropic", kind: "agent_turn", amountUsd: 0.91 });
    core.addCost(projectId, { provider: "gemini", kind: "render", amountUsd: 0.18, meta: { estimated: true } });
  };
  const { result } = await run(["--agent", "--views", "sample-street-side,sample-from-above", "--label", "agent-try", "--yes"], { runAgent });

  assert.equal(agentRuns.length, 1, "one agent run");
  const inputs = core.listInputs(agentRuns[0]!.projectId);
  assert.equal(inputs.filter((i) => i.kind === "snapshot").length, 2, "the agent ran on the seeded sample-building fixture");
  assert.equal(inputs.filter((i) => i.kind === "reference").length, 2);
  assert.ok(agentRuns[0]!.message.trim().length > 0);

  const runJson = readRun(result.dir);
  assert.ok(runJson.commit.includes(headCommit().slice(0, 7)));
  assert.equal(runJson.imageModel, IMAGE_MODEL);
  approx(runJson.agentCostUsd, 0.91, "agent cost");
  approx(runJson.imageCostUsd, 0.18, "image cost");
  const text = JSON.stringify(runJson);
  assert.ok(text.includes(caveat("street-side.jpg")) && text.includes(caveat("from-above.jpg")), "the agent's notes on its chosen renders are recorded");

  const shown = imgSrcs(readIndex(result.dir)).map((src) => imageFromSrc(src, result.dir).path);
  for (const id of ["sample-street-side", "sample-from-above"]) {
    const entry = viewIn(runJson, id);
    assert.equal(entry.renders?.length, 1, `${id}: the one chosen render`);
    const file = resolve(result.dir, entry.renders[0].file);
    const info = await imageInfo(file);
    assert.equal(info.format, "jpeg");
    assert.ok(info.width <= 1600, `${id}: ${info.width} px wide`);
    assert.ok(isGreen(await meanColour(file)), `${id}: the output is not the render the agent chose`);
    assert.equal(typeof entry.renders[0].structure, "number");
    assert.ok(shown.includes(file), `index.html does not show the render of ${id}`);
  }
});
