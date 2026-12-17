// How well the check of a render against its source (issue #112) finds what differs: pictures in which
// a script changed one thing, or nothing, are checked, and the findings compared with what was changed.
//   node evals/check-cases.ts
// Paid: one check per case; the cost is stated and confirmed first. The designs are the owner's, listed in
// check-cases.json in the owner's folder (evals/local):
//   { "designs": [{ "name": "...", "kind": "exterior" | "interior", "heldBack": false, "source": "<file in that folder>",
//     "changes": [{ "change": "unchanged" }, { "change": "recolour", "box": [0.4, 0.3, 0.5, 0.5] },
//                 { "change": "move", "box": [0.4, 0.3, 0.5, 0.5], "to": [0.7, 0.1] }] }] }
// At least three designs, one of them an interior, and one kept back: it is not looked at while the checker's
// wording is tuned, and is scored apart.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { findDifferences, type Finding } from "@renderism/agent";
import { CHECK_ESTIMATE_USD } from "@renderism/ai";
import { pngFromPixels, readPixels, type Box, type Pixels } from "@renderism/images";
import { checkCamera } from "@renderism/verification";
import { z } from "zod";
import { evalsDir, relativeFile } from "./benchmark.ts";
import { askOnStdin } from "./run.ts";
import { usd } from "./run-options.ts";
import { localDir } from "./seed.ts";

// --- The cases ---------------------------------------------------------------------------------------

const fraction = z.number().min(0).max(1);
const box = z.tuple([fraction, fraction, fraction, fraction])
  .refine(([left, top, right, bottom]) => right > left && bottom > top, "a box is [left, top, right, bottom] as fractions, right of left and below top");
const place = z.tuple([fraction, fraction]);
const change = z.discriminatedUnion("change", [
  z.object({ change: z.literal("unchanged") }),
  z.object({ change: z.enum(["remove", "recolour"]), box }),
  z.object({ change: z.enum(["add", "move", "count"]), box, to: place.describe("The new left top corner") }),
]);
/** What a case changes in a picture: nothing, what is in the box, or a copy of that put somewhere else. */
export type Change = z.infer<typeof change>;

/** A rectangle in whole pixels. */
type Part = { left: number; top: number; width: number; height: number };

/** Two colours far from each other, so that one of them is always far from what is recoloured. */
const PAINTS = [[176, 66, 40], [60, 120, 170]] as const;

/** Changes the colour of every pixel of a part: `paint` gets its position and its colour, channel by channel. */
function repaint({ data, width }: Pixels, part: Part, paint: (x: number, y: number, channel: number, value: number) => number) {
  for (let y = part.top; y < part.top + part.height; y++) {
    for (let x = part.left; x < part.left + part.width; x++) {
      for (let channel = 0; channel < 3; channel++) {
        const at = (y * width + x) * 3 + channel;
        data[at] = Math.round(paint(x, y, channel, data[at] ?? 0));
      }
    }
  }
}

/** Covers a part with what surrounds it: every pixel is mixed from the four just outside the part in its row and column, the nearer the more. */
function cover(picture: Pixels, part: Part) {
  const original = Buffer.from(picture.data);
  const right = part.left + part.width, bottom = part.top + part.height;
  repaint(picture, part, (x, y, channel) => {
    let sum = 0, weights = 0;
    for (const [atX, atY] of [[part.left - 1, y], [right, y], [x, part.top - 1], [x, bottom]] as const) {
      if (atX < 0 || atY < 0 || atX >= picture.width || atY >= picture.height) continue;
      const weight = 1 / (Math.abs(atX - x) + Math.abs(atY - y));
      sum += weight * (original[(atY * picture.width + atX) * 3 + channel] ?? 0);
      weights += weight;
    }
    return weights ? sum / weights : 255; // the part is the whole picture: nothing surrounds it
  });
}

/** The mean colour of a part. */
function meanColour({ data, width }: Pixels, part: Part): number[] {
  const sums = [0, 0, 0];
  for (let y = part.top; y < part.top + part.height; y++) {
    const row = data.subarray((y * width + part.left) * 3, (y * width + part.left + part.width) * 3);
    row.forEach((value, i) => { sums[i % 3] = (sums[i % 3] ?? 0) + value; });
  }
  return sums.map((sum) => sum / (part.width * part.height));
}

/** Mixes a paint into a part, so that its texture and shading stay. */
function recolour(picture: Pixels, part: Part) {
  const mean = meanColour(picture, part);
  const distance = (paint: readonly number[]) => Math.hypot(...mean.map((value, channel) => value - (paint[channel] ?? 0)));
  const paint = distance(PAINTS[0]) > distance(PAINTS[1]) ? PAINTS[0] : PAINTS[1];
  repaint(picture, part, (_x, _y, channel, value) => value * 0.4 + (paint[channel] ?? 0) * 0.6);
}

/** A picture with one thing changed, and the places that changed: none for "unchanged", the old and the new one for "move". */
export async function makeCheckCase(source: Buffer, what: Change): Promise<{ render: Buffer; areas: Box[] }> {
  const picture = await readPixels(source);
  if (what.change === "unchanged") return { render: await pngFromPixels(picture), areas: [] };

  const [left, top, right, bottom] = what.box;
  const from: Part = {
    left: Math.round(left * picture.width), top: Math.round(top * picture.height),
    width: Math.round((right - left) * picture.width), height: Math.round((bottom - top) * picture.height),
  };
  if (from.width < 1 || from.height < 1) throw new Error(`the box ${what.box.join(", ")} is smaller than a pixel of the picture`);
  if (!("to" in what)) {
    (what.change === "remove" ? cover : recolour)(picture, from);
    return { render: await pngFromPixels(picture), areas: [what.box] };
  }

  const there: Box = [what.to[0], what.to[1], what.to[0] + right - left, what.to[1] + bottom - top];
  const to: Part = { ...from, left: Math.round(there[0] * picture.width), top: Math.round(there[1] * picture.height) };
  if (to.left + to.width > picture.width || to.top + to.height > picture.height) {
    throw new Error(`a part of the size of ${what.box.join(", ")} does not fit into the picture at ${what.to.join(", ")}`);
  }
  const original = Buffer.from(picture.data);
  if (what.change === "move") cover(picture, from);
  repaint(picture, to, (x, y, channel) => original[((y - to.top + from.top) * picture.width + x - to.left + from.left) * 3 + channel] ?? 0);
  return { render: await pngFromPixels(picture), areas: what.change === "move" ? [what.box, there] : [there] };
}

// --- The score ---------------------------------------------------------------------------------------

type Found = Pick<Finding, "area" | "importance">;
export type CaseResult = { design: string; heldBack: boolean; areas: Box[]; findings: Found[] };
export type Score = {
  changes: number;
  /** Changes with a finding whose area overlaps the place that changed. */
  found: number;
  share: number;
  /** Pairs in which nothing was changed, and the most important findings any of them got: all of those are false. */
  unchanged: number;
  mostFalseImportant: number;
};

/** The acceptance criteria of #112: on the designs the wording was tuned on, and, within 10 points, on the one kept back. */
const REQUIRED = { share: 0.85, heldBackShare: 0.75, falseImportant: 1 };

const overlap = (a: Box, b: Box) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
const isFound = ({ areas, findings }: CaseResult) => areas.some((area) => findings.some((finding) => overlap(area, finding.area)));

function scoreOf(results: CaseResult[]): Score {
  const changed = results.filter(({ areas }) => areas.length > 0);
  const unchanged = results.filter(({ areas }) => areas.length === 0);
  const found = changed.filter(isFound).length;
  return {
    changes: changed.length, found, share: changed.length ? found / changed.length : 0,
    unchanged: unchanged.length,
    mostFalseImportant: Math.max(0, ...unchanged.map(({ findings }) => findings.filter(({ importance }) => importance === "important").length)),
  };
}

export function scoreCheckCases(results: CaseResult[]): { tuned: Score; heldBack: Score; passed: boolean } {
  const tuned = scoreOf(results.filter((result) => !result.heldBack));
  const heldBack = scoreOf(results.filter((result) => result.heldBack));
  const passed = tuned.share >= REQUIRED.share && heldBack.share >= REQUIRED.heldBackShare &&
    Math.max(tuned.mostFalseImportant, heldBack.mostFalseImportant) <= REQUIRED.falseImportant;
  return { tuned, heldBack, passed };
}

// --- The run -----------------------------------------------------------------------------------------

export type Design = { name: string; kind: "exterior" | "interior"; heldBack: boolean; source: Buffer; changes: Change[] };
export type CheckCasesDeps = {
  check: (source: Buffer, render: Buffer) => Promise<{ findings: Found[] }>;
  /** Asks the question about the cost; resolves true for a yes. */
  confirm: (question: string) => Promise<boolean>;
  log: (line: string) => void;
};

/** Refuses designs that cannot show what the run is for, before anything is paid. */
function assertDesigns(designs: Design[]) {
  if (designs.length < 3) throw new Error(`The run needs at least three designs, and there ${designs.length === 1 ? "is 1" : `are ${designs.length}`}.`);
  if (!designs.some((design) => design.kind === "interior")) throw new Error("At least one of the designs has to be an interior.");
  if (designs.filter((design) => design.heldBack).length !== 1) throw new Error("Exactly one design has to be kept back (heldBack), and not looked at while the wording is tuned.");
  for (const { name, changes } of designs) {
    if (!changes.some((what) => what.change === "unchanged")) throw new Error(`The design "${name}" needs an unchanged pair, to count false findings.`);
    if (changes.every((what) => what.change === "unchanged")) throw new Error(`The design "${name}" needs at least one change to find.`);
  }
}

const scoreLine = (name: string, { changes, found, share, unchanged, mostFalseImportant }: Score) =>
  `${name}: ${found} of ${changes} changes found (${Math.round(share * 100)} %); at most ${mostFalseImportant} false important findings on one of ${unchanged} unchanged pairs.`;

/** Makes the cases, asks about the cost, checks every case once and scores the findings; undefined without a yes. */
export async function runCheckCases(designs: Design[], { check, confirm, log }: CheckCasesDeps): Promise<ReturnType<typeof scoreCheckCases> | undefined> {
  assertDesigns(designs);
  // Made before the question: a box that does not fit is found before anything is paid.
  const cases = [];
  for (const { name, heldBack, source, changes } of designs) {
    for (const what of changes) cases.push({ design: name, heldBack, source, change: what.change, ...(await makeCheckCase(source, what)) });
  }
  if (!(await confirm(`Check ${cases.length} pairs at about ${usd(CHECK_ESTIMATE_USD)} each: spend about ${usd(cases.length * CHECK_ESTIMATE_USD)}? [y/N] `))) {
    log("Nothing was run.");
    return undefined;
  }

  const results: CaseResult[] = [];
  for (const { design, heldBack, source, change: changed, render, areas } of cases) {
    const result: CaseResult = { design, heldBack, areas, findings: (await check(source, render)).findings };
    results.push(result);
    const important = result.findings.filter(({ importance }) => importance === "important").length;
    log(`${design}, ${changed}: ${areas.length ? (isFound(result) ? "found, " : "missed, ") : ""}${result.findings.length} findings, ${important} important`);
  }
  const score = scoreCheckCases(results);
  log(scoreLine("Tuned on", score.tuned));
  log(scoreLine("Kept back", score.heldBack));
  log(score.passed ? "Passed." : "Not passed.");
  return score;
}

// --- The command line --------------------------------------------------------------------------------

const designList = z.object({
  designs: z.array(z.object({ name: z.string().min(1), kind: z.enum(["exterior", "interior"]), heldBack: z.boolean(), source: relativeFile, changes: z.array(change).min(1) })),
});

function ownersDesigns(): Design[] {
  const file = join(localDir(), "check-cases.json");
  if (!existsSync(file)) {
    throw new Error(`The run needs at least three designs, one of them an interior and one kept back. List them in ${file}; the form is described at the top of evals/check-cases.ts.`);
  }
  const list = designList.safeParse(JSON.parse(readFileSync(file, "utf8")));
  if (!list.success) throw new Error(`${file}: ${z.prettifyError(list.error)}`);
  return list.data.designs.map((design) => ({ ...design, source: readFileSync(join(localDir(), design.source)) }));
}

/** The app's own check of a pair, without a project: no brief, and nothing the user asked for. */
async function paidCheck(source: Buffer, render: Buffer, onBilled: (usd: number | null) => void) {
  const dir = mkdtempSync(join(tmpdir(), "renderism-check-case-"));
  try {
    const files = { source: join(dir, "source"), render: join(dir, "render.png") };
    writeFileSync(files.source, source);
    writeFileSync(files.render, render);
    const framing = await checkCamera(files.source, files.render);
    return { findings: await findDifferences({ ...files, framing, allowed: { scene: "", look: "", asked: [] } }, { signal: new AbortController().signal, onBilled }) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const envFile = resolve(evalsDir, "..", ".env.local");
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  let spentUsd = 0;
  try {
    const designs = ownersDesigns();
    if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set. Add it to .env.local in the repository folder.");
    const score = await runCheckCases(designs, {
      check: (source, render) => paidCheck(source, render, (cost) => { spentUsd += cost ?? CHECK_ESTIMATE_USD; }),
      confirm: askOnStdin, log: console.log,
    });
    process.exitCode = score && !score.passed ? 1 : 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
  // Also after a failure: the checks before it were paid for.
  if (spentUsd > 0) console.log(`Spent ${usd(spentUsd)}.`);
}
