// Issue #5 (G5 · Benchmark runner): the blind comparison page of two runs. No paid call: the image model is stubbed.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { test } from "node:test";
import { NOW, imageFromSrc, imgSrcs, isolate, seeded, solid, stubImageModel, tempDir, withoutScripts } from "./helpers.ts";

isolate("renderism-compare-");
await import("@renderism/core");

const comparer = () => import("../compare.ts");

test("comparison: the sides are shuffled per view, and the same random source gives the same order", async () => {
  const { shuffleSides } = await comparer();
  const views = Array.from({ length: 20 }, (_, i) => `view-${String(i + 1).padStart(2, "0")}`);
  const sides = shuffleSides(views, seeded(42));
  assert.deepEqual(sides.map((s: { view: string }) => s.view).sort(), views, "every view exactly once");
  for (const side of sides) assert.ok(side.left === "A" || side.left === "B", JSON.stringify(side));
  const aLeft = sides.filter((s: { left: string }) => s.left === "A").length;
  assert.ok(aLeft > 0 && aLeft < views.length, `run A is on the left in ${aLeft} of ${views.length} views`);
  assert.deepEqual(shuffleSides(views, seeded(42)), sides);
});

test("comparison: there is no result line until every view has a choice", async () => {
  const { resultLine } = await comparer();
  const names = { A: "2026-12-12-before", B: "2026-12-13-after" };
  const sides = [{ view: "sample-street-side", left: "A" }, { view: "sample-from-above", left: "B" }];
  assert.equal(resultLine(names, sides, {}), null);
  assert.equal(resultLine(names, sides, { "sample-street-side": "left" }), null);
  assert.equal(typeof resultLine(names, sides, { "sample-street-side": "left", "sample-from-above": "right" }), "string");
});

test("comparison: the result line names the winning run of each view", async () => {
  const { resultLine } = await comparer();
  const names = { A: "2026-12-12-before", B: "2026-12-13-after" };
  const sides = [{ view: "sample-street-side", left: "A" }, { view: "sample-from-above", left: "B" }];
  const winner = (line: string, view: string, run: string) =>
    assert.match(line, new RegExp(`${view}\\W+${run.replaceAll("-", "\\-")}`), `"${line}" should give ${view} to ${run}`);

  const bothLeft = resultLine(names, sides, { "sample-street-side": "left", "sample-from-above": "left" });
  winner(bothLeft, "sample-street-side", names.A);
  winner(bothLeft, "sample-from-above", names.B);

  const bothRight = resultLine(names, sides, { "sample-street-side": "right", "sample-from-above": "right" });
  winner(bothRight, "sample-street-side", names.B);
  winner(bothRight, "sample-from-above", names.A);
});

test("comparison page: both runs' renders of each view, with the run names hidden from the page", async () => {
  const { parseRunArgs, runBenchmark } = await import("../run.ts");
  const { comparePage } = await comparer();
  const resultsDir = tempDir("renderism-results-");
  const makeRun = async (label: string, colour: string) => {
    const { generate } = stubImageModel((call) => solid(call, colour));
    const { dir } = await runBenchmark(parseRunArgs(["--views", "sample-street-side,sample-from-above", "--label", label, "--yes"]), {
      generate, resultsDir, now: NOW, log: () => {}, confirm: async () => true,
    });
    return dir as string;
  };
  const runA = await makeRun("alpha", "#a04040");
  const runB = await makeRun("bravo", "#4040a0");

  const outDir = tempDir("renderism-compare-page-");
  const page = await comparePage(runA, runB, { random: seeded(7), outDir });
  assert.ok(existsSync(page.file), "the comparison page was not written");
  assert.deepEqual(page.sides.map((s: { view: string }) => s.view).sort(), ["sample-from-above", "sample-street-side"]);

  const html = readFileSync(page.file, "utf8");
  const visible = withoutScripts(html);
  for (const name of [basename(runA), basename(runB), "alpha", "bravo"]) {
    assert.ok(!visible.includes(name), `the page shows or links "${name}" before the choices are made`);
  }
  const srcs = imgSrcs(html);
  assert.ok(srcs.length >= 4, `the page shows ${srcs.length} images; two renders per view need 4`);
  for (const src of srcs) {
    const image = imageFromSrc(src, dirname(page.file));
    if (image.path) assert.ok(existsSync(image.path), `the page points at a missing file ${image.path}`);
  }
});
