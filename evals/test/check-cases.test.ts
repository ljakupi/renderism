// Issue #112 (C9 · Check every render against its source, area by area): the test cases made by
// script, up to the paid call. The checking model is a stand-in here; the real run is the owner's to approve.
//
// The contract, evals/check-cases.ts:
//   Change = { change: "unchanged" } | { change: "remove" | "recolour"; box: Box }
//          | { change: "add" | "move" | "count"; box: Box; to: [left, top] }
//     "remove" covers the box with what surrounds it, "recolour" gives it another colour, "add" and
//     "count" put a copy of it at `to`, "move" takes it there.
//   makeCheckCase(source: Buffer, change): Promise<{ render: Buffer; areas: Box[] }>
//     `areas` are the places that changed: none for "unchanged", the old and the new one for "move".
//   scoreCheckCases(results: CaseResult[]): { tuned: Score; heldBack: Score; passed: boolean }
//   CaseResult = { design: string; heldBack: boolean; areas: Box[]; findings: { area: Box; importance }[] }
//   Score = { changes; found; share; unchanged; mostFalseImportant }
//     A change is found when a finding's area overlaps one of its areas. `share` is found / changes.
//     Passed: at least 85 % found and at most one important finding on every unchanged pair; on the
//     design that was kept back the same, within 10 points.
//   runCheckCases(designs: Design[], deps: { check, confirm, log }): Promise<ReturnType<scoreCheckCases> | undefined>
//   Design = { name; kind: "exterior" | "interior"; heldBack: boolean; source: Buffer; changes: Change[] }
//     check(source: Buffer, render: Buffer): Promise<{ findings }>, confirm(question): Promise<boolean>.
//     States the estimated cost in the question; without a yes it checks nothing and returns undefined.
//     Refused before the question: fewer than three designs, none of them an interior, or not exactly
//     one kept back, and a design without an unchanged pair or without a change.
//   `node evals/check-cases.ts` runs it on the owner's designs; where they are missing it says so and ends with an error.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { evalsDir, isolate, sharp, tempDir } from "./helpers.ts";

isolate("renderism-check-cases-");
type Box = [number, number, number, number];
type Change = { change: string; box?: Box; to?: [number, number] };
type Finding = { area: Box; importance: "important" | "minor" };
type Score = { changes: number; found: number; share: number; unchanged: number; mostFalseImportant: number };
type Outcome = { tuned: Score; heldBack: Score; passed: boolean };
type CaseResult = { design: string; heldBack: boolean; areas: Box[]; findings: Finding[] };
type Design = { name: string; kind: "exterior" | "interior"; heldBack: boolean; source: Buffer; changes: Change[] };
type Deps = { check: (source: Buffer, render: Buffer) => Promise<{ findings: Finding[] }>; confirm: (question: string) => Promise<boolean>; log: (line: string) => void };
const cases = () => import("../check-cases.ts" as string) as Promise<{
  makeCheckCase: (source: Buffer, change: Change) => Promise<{ render: Buffer; areas: Box[] }>;
  scoreCheckCases: (results: CaseResult[]) => Outcome;
  runCheckCases: (designs: Design[], deps: Deps) => Promise<Outcome | undefined>;
}>;

const source = readFileSync(join(evalsDir, "fixtures/sample-building/views/street-side.jpg"));
const BOX: Box = [0.4, 0.3, 0.5, 0.5];
const THERE: Box = [0.7, 0.1, 0.8, 0.3];
const to: [number, number] = [0.7, 0.1];

/** The mean difference of two pictures inside and outside the areas (which count with 1 % around them), 0 to 255. */
async function difference(a: Buffer, b: Buffer, areas: Box[]) {
  const raw = (image: Buffer) => sharp(image).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const [one, two] = [await raw(a), await raw(b)];
  assert.deepEqual([two.info.width, two.info.height], [one.info.width, one.info.height], "the same size");
  const sums = { inside: 0, outside: 0 }, counts = { inside: 0, outside: 0 };
  for (let i = 0; i < one.info.width * one.info.height; i++) {
    const x = (i % one.info.width) / one.info.width, y = Math.floor(i / one.info.width) / one.info.height;
    const where = areas.some(([x0, y0, x1, y1]) => x >= x0 - 0.01 && x <= x1 + 0.01 && y >= y0 - 0.01 && y <= y1 + 0.01) ? "inside" : "outside";
    counts[where]++;
    for (let c = 0; c < 3; c++) sums[where] += Math.abs(one.data[i * 3 + c] - two.data[i * 3 + c]) / 3;
  }
  return { inside: counts.inside ? sums.inside / counts.inside : 0, outside: sums.outside / counts.outside };
}
const nearBox = (actual: Box | undefined, expected: Box) => assert.ok(actual?.every((v, i) => Math.abs(v - expected[i]!) < 0.005), `${actual}, not ${expected}`);

for (const [change, places] of [["remove", [BOX]], ["recolour", [BOX]], ["add", [THERE]], ["count", [THERE]], ["move", [BOX, THERE]]] as const) {
  test(`a scripted case: "${change}" changes one thing, and the case says where`, async () => {
    const { makeCheckCase } = await cases();
    const made = await makeCheckCase(source, { change, box: BOX, ...(change === "remove" || change === "recolour" ? {} : { to }) });
    assert.equal(made.areas.length, places.length);
    for (const [i, place] of places.entries()) {
      nearBox(made.areas[i], place);
      const here = await difference(source, made.render, [place]);
      assert.ok(here.inside > 4, `${change}: something changed in ${place} (${here.inside.toFixed(1)})`);
    }
    const all = await difference(source, made.render, [...places]);
    assert.ok(all.outside < 1.5, `${change}: nothing else did (${all.outside.toFixed(2)})`);
  });
}

test("a scripted case: an unchanged pair has no area, and nothing in it changed", async () => {
  const { makeCheckCase } = await cases();
  const made = await makeCheckCase(source, { change: "unchanged" });
  assert.deepEqual(made.areas, []);
  assert.ok((await difference(source, made.render, [])).outside < 1.5);
});

// --- The score ---------------------------------------------------------------------------------------

const ELSEWHERE: Box = [0, 0.8, 0.2, 1];
const at = (area: Box, importance: Finding["importance"] = "important"): Finding => ({ area, importance });
/** `found` of `changes` changes found, and unchanged pairs with so many important findings each. */
const results = (heldBack: boolean, changes: number, found: number, falseImportant: number[]): CaseResult[] => [
  ...Array.from({ length: changes }, (_, i): CaseResult => ({ design: "d", heldBack, areas: [BOX], findings: i < found ? [at([0.3, 0.2, 0.6, 0.6], "minor")] : [at(ELSEWHERE)] })),
  ...falseImportant.map((n): CaseResult => ({ design: "d", heldBack, areas: [], findings: [...Array.from({ length: n }, () => at(BOX)), at(BOX, "minor"), at(BOX, "minor")] })),
];
const passes = async (tuned: CaseResult[], heldBack: CaseResult[]) => (await cases()).scoreCheckCases([...tuned, ...heldBack]).passed;

test("the score counts a change as found only when a finding is in the right area, apart for the design kept back", async () => {
  const { scoreCheckCases } = await cases();
  const score = scoreCheckCases([...results(false, 20, 18, [1, 0]), ...results(true, 10, 9, [1])]);
  assert.deepEqual(score.tuned, { changes: 20, found: 18, share: 0.9, unchanged: 2, mostFalseImportant: 1 });
  assert.deepEqual(score.heldBack, { changes: 10, found: 9, share: 0.9, unchanged: 1, mostFalseImportant: 1 });
  assert.equal(score.passed, true);
});

test("a thing that moved is found at its old or its new place, and counts once", async () => {
  const { scoreCheckCases } = await cases();
  const moved = (findings: Finding[]): CaseResult => ({ design: "d", heldBack: false, areas: [BOX, THERE], findings });
  const { tuned } = scoreCheckCases([moved([at(BOX)]), moved([at(THERE)]), moved([at(BOX), at(THERE)]), moved([at(ELSEWHERE)]), ...results(true, 1, 1, [0])]);
  assert.deepEqual([tuned.changes, tuned.found], [4, 3]);
});

test("the score passes from 85 % found and at most one false important finding per unchanged pair, not below", async () => {
  const good = results(true, 20, 18, [0]);
  assert.equal(await passes(results(false, 20, 17, [1, 1]), good), true, "85 %");
  assert.equal(await passes(results(false, 20, 16, [1, 1]), good), false, "80 %");
  assert.equal(await passes(results(false, 20, 20, [0, 0, 2]), good), false, "two on one pair, though fewer than one on average");
});

test("the design kept back passes within 10 points of the same, not further below", async () => {
  const good = results(false, 20, 17, [1]);
  assert.equal(await passes(good, results(true, 20, 16, [1])), true, "80 %, after 85 %");
  assert.equal(await passes(good, results(true, 20, 14, [1])), false, "70 %, after 85 %");
  assert.equal(await passes(good, results(true, 20, 18, [2])), false, "two false important findings on its unchanged pair");
});

// --- The run, up to the paid call ---------------------------------------------------------------------

const design = (name: string, over: Partial<Design> = {}): Design =>
  ({ name, kind: "exterior", heldBack: false, source, changes: [{ change: "unchanged" }, { change: "recolour", box: BOX }], ...over });
const threeDesigns = () => [design("one"), design("two", { kind: "interior" }), design("three", { heldBack: true })];
async function run(designs: Design[], yes: boolean) {
  const said: string[] = [], asked: string[] = [];
  let checks = 0;
  const { runCheckCases } = await cases();
  const outcome = runCheckCases(designs, {
    log: (line) => void said.push(line),
    confirm: async (question) => { assert.equal(checks, 0, "asked before the first check"); asked.push(question); return yes; },
    check: async () => { checks++; return { findings: [at(BOX)] }; },
  });
  return { outcome, said, asked, checks: () => checks };
}

test("the run states its cost and asks first; without a yes nothing is checked", async () => {
  const { outcome, asked, checks } = await run(threeDesigns(), false);
  assert.equal(await outcome, undefined);
  assert.equal(asked.length, 1);
  assert.match(asked[0]!, /\$\d+\.\d\d/);
  assert.equal(checks(), 0);
});

test("the run checks every case of every design once and scores the one kept back apart", async () => {
  const { outcome, checks } = await run(threeDesigns(), true);
  const score = await outcome;
  assert.equal(checks(), 6);
  assert.deepEqual([score?.tuned.changes, score?.tuned.found, score?.tuned.unchanged], [2, 2, 2]);
  assert.deepEqual([score?.heldBack.changes, score?.heldBack.found, score?.heldBack.unchanged], [1, 1, 1]);
});

test("a run that cannot show the criterion is refused before the question: fewer than three designs, no interior, not one kept back, or a design without an unchanged pair or a change", async () => {
  const [one, two, three] = threeDesigns() as [Design, Design, Design];
  const refused: [Design[], RegExp][] = [
    [[two, three], /three/],
    [[one, { ...two, kind: "exterior" }, three], /interior/],
    [[one, two, { ...three, heldBack: false }], /kept back|held back/],
    [[{ ...one, heldBack: true }, two, three], /kept back|held back/],
    [[{ ...one, changes: [{ change: "recolour", box: BOX }] }, two, three], /unchanged/],
    [[{ ...one, changes: [{ change: "unchanged" }] }, two, three], /change/],
  ];
  for (const [designs, why] of refused) {
    const { outcome, asked, checks } = await run(designs, true);
    await assert.rejects(outcome, why);
    assert.deepEqual([asked.length, checks()], [0, 0]);
  }
});

test("on the command line, without the owner's designs, it says that three designs are needed and ends with an error", () => {
  const { ANTHROPIC_API_KEY: _key, ...env } = process.env;
  const { status, stderr, stdout } = spawnSync(process.execPath, [join(evalsDir, "check-cases.ts")], {
    encoding: "utf8", input: "", timeout: 60_000,
    env: { ...env, ANTHROPIC_API_KEY: "", ANTHROPIC_BASE_URL: "http://127.0.0.1:9", RENDERISM_DATA_DIR: tempDir("renderism-check-cli-"), RENDERISM_EVALS_LOCAL: tempDir("renderism-check-cli-local-") },
  });
  assert.equal(status, 1, stdout + stderr);
  assert.match(stderr, /three designs/i);
});
