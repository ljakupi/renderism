// Issue #5 (G5 · Benchmark runner): the blind comparison page of two runs. No paid call: the image model is stubbed.
// The page compares every repeat (owner's decision of 2026-12-13): one row per view and repeat number, run A's
// render n against run B's render n, each shuffled and chosen separately; the result line gives, per view, how
// many pairs each run won.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { test } from "node:test";
import { NOW, imageFromSrc, imgSrcs, isolate, seeded, solid, stubImageModel, tempDir, withoutScripts } from "./helpers.ts";

isolate("renderism-compare-");
await import("@renderism/core");

const comparer = () => import("../compare.ts");

type Row = { view: string; repeat: number };
type Side = Row & { left: "A" | "B" };
const label = (row: Row) => `${row.view} #${row.repeat}`;

test("comparison: every row (view and repeat) is shuffled on its own, and the same random source gives the same order", async () => {
  const { shuffleSides } = await comparer();
  const rows: Row[] = Array.from({ length: 10 }, (_, i) => `view-${String(i + 1).padStart(2, "0")}`).flatMap((view) => [{ view, repeat: 1 }, { view, repeat: 2 }]);
  const sides: Side[] = shuffleSides(rows, seeded(42));
  assert.deepEqual(sides.map(label).sort(), rows.map(label).sort(), "every view and repeat exactly once");
  for (const side of sides) assert.ok(side.left === "A" || side.left === "B", JSON.stringify(side));
  const aLeft = sides.filter((s) => s.left === "A").length;
  assert.ok(aLeft > 0 && aLeft < rows.length, `run A is on the left in ${aLeft} of ${rows.length} rows`);
  // Repeats of one view are not all given the same side.
  const mixedViews = new Set(rows.map((r) => r.view).filter((view) => new Set(sides.filter((s) => s.view === view).map((s) => s.left)).size === 2));
  assert.ok(mixedViews.size > 0, "every view has the same run on the left in all its repeats");
  assert.deepEqual(shuffleSides(rows, seeded(42)), sides);
});

test("comparison: there is no result line until every row has a choice", async () => {
  const { resultLine, rowKey } = await comparer();
  const names = { A: "2026-12-12-before", B: "2026-12-13-after" };
  const sides: Side[] = [
    { view: "sample-street-side", repeat: 1, left: "A" }, { view: "sample-street-side", repeat: 2, left: "B" }, { view: "sample-from-above", repeat: 1, left: "B" },
  ];
  const choose = (picks: [Side, "left" | "right"][]) => Object.fromEntries(picks.map(([side, pick]) => [rowKey(side), pick]));
  assert.equal(resultLine(names, sides, {}), null);
  assert.equal(resultLine(names, sides, choose([[sides[0]!, "left"], [sides[2]!, "left"]])), null, "a repeat without a choice");
  assert.equal(typeof resultLine(names, sides, choose([[sides[0]!, "left"], [sides[1]!, "right"], [sides[2]!, "left"]])), "string");
});

test("comparison: the result line gives per view how many pairs each run won", async () => {
  const { resultLine, rowKey } = await comparer();
  const names = { A: "2026-12-12-before", B: "2026-12-13-after" };
  const street = "sample-street-side";
  const above = "sample-from-above";
  const sides: Side[] = [
    { view: street, repeat: 1, left: "A" }, { view: street, repeat: 2, left: "B" }, { view: street, repeat: 3, left: "A" },
    { view: above, repeat: 1, left: "B" },
  ];
  // street: left (A), left (B), left (A) → A 2, B 1. above: right (A) → A 1, B 0.
  const picks: ("left" | "right")[] = ["left", "left", "left", "right"];
  const line: string = resultLine(names, sides, Object.fromEntries(sides.map((side, i) => [rowKey(side), picks[i]])));
  assert.equal(typeof line, "string");

  /** The part of the line about one view: from its id to the next view id. */
  const segment = (view: string) => {
    const start = line.indexOf(view);
    assert.ok(start >= 0, `"${line}" does not name ${view}`);
    const next = [street, above].map((v) => line.indexOf(v, start + view.length)).filter((i) => i > start);
    return line.slice(start, next.length ? Math.min(...next) : undefined);
  };
  const won = (view: string, run: string, count: number) =>
    assert.match(segment(view), new RegExp(`${run.replaceAll("-", "\\-")}\\W+${count}(?!\\d)`), `"${line}" should give ${run} ${count} pair(s) of ${view}`);
  won(street, names.A, 2);
  won(street, names.B, 1);
  won(above, names.A, 1);
  won(above, names.B, 0);
});

/** Two runs of both sample views, made with the image model stubbed. */
async function makeRuns(repeatA: number, repeatB: number) {
  const { parseRunArgs, runBenchmark } = await import("../run.ts");
  const resultsDir = tempDir("renderism-results-");
  const makeRun = async (runLabel: string, colour: string, repeat: number) => {
    const { generate } = stubImageModel((call) => solid(call, colour));
    const { dir } = await runBenchmark(parseRunArgs(["--views", "sample-street-side,sample-from-above", "--label", runLabel, "--repeat", String(repeat), "--yes"]), {
      generate, resultsDir, now: NOW, log: () => {}, confirm: async () => true,
    });
    return dir as string;
  };
  return { runA: await makeRun("alpha", "#a04040", repeatA), runB: await makeRun("bravo", "#4040a0", repeatB) };
}

test("comparison page: one row per view and repeat number of both runs, with the run names hidden from the page", async () => {
  const { comparePage } = await comparer();
  const { runA, runB } = await makeRuns(2, 2);
  const outDir = tempDir("renderism-compare-page-");
  const page = await comparePage(runA, runB, { random: seeded(7), outDir });
  assert.ok(existsSync(page.file), "the comparison page was not written");
  assert.deepEqual(page.sides.map(label).sort(), ["sample-from-above #1", "sample-from-above #2", "sample-street-side #1", "sample-street-side #2"]);

  const html = readFileSync(page.file, "utf8");
  const visible = withoutScripts(html);
  for (const name of [basename(runA), basename(runB), "alpha", "bravo"]) {
    assert.ok(!visible.includes(name), `the page shows or links "${name}" before the choices are made`);
  }
  const srcs = imgSrcs(html);
  assert.ok(srcs.length >= 8, `the page shows ${srcs.length} images; two renders per row need 8`);
  for (const src of srcs) {
    const image = imageFromSrc(src, dirname(page.file));
    if (image.path) assert.ok(existsSync(image.path), `the page points at a missing file ${image.path}`);
  }
});

test("comparison page: a repeat number only one run has is not compared", async () => {
  const { comparePage } = await comparer();
  const { runA, runB } = await makeRuns(2, 1);
  const page = await comparePage(runA, runB, { random: seeded(7), outDir: tempDir("renderism-compare-page-") });
  assert.deepEqual(page.sides.map(label).sort(), ["sample-from-above #1", "sample-street-side #1"]);
});
