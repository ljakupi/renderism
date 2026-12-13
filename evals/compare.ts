// A blind comparison of two benchmark runs: one row per view and repeat number (run A's render n against run
// B's render n), each with the two renders side by side in a shuffled order and without the runs' names. The
// viewer clicks the one they prefer in every row; after the last choice the page names the runs and gives a
// result line to paste into a pull request.
//   node evals/compare.ts <run folder A> <run folder B>
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { imageSize } from "@renderism/render";
import { z } from "zod";
import { evalsDir, viewId } from "./benchmark.ts";
import { escapeHtml, href, jsonForScript, page } from "./html.ts";
import { localDir } from "./seed.ts";

export type Run = "A" | "B";
/** One comparison: the renders of a view made in the same repeat of both runs. */
export type Row = { view: string; repeat: number };
export type Side = Row & { left: Run };
export type Choice = "left" | "right";

/** The key of a row in the choices. Self-contained: the page runs this same function. */
export function rowKey(row: Row): string {
  return `${row.view}#${row.repeat}`;
}

/** Which run is shown on the left, decided per row by `random` (seed it to repeat an order). */
export function shuffleSides(rows: Row[], random: () => number = Math.random): Side[] {
  return rows.map((row) => ({ view: row.view, repeat: row.repeat, left: random() < 0.5 ? "A" : "B" }));
}

/**
 * The line to paste into a pull request: per view, how many pairs each run won, then the totals; null until
 * every row has a choice. Self-contained apart from `rowKey`: the page runs this same function.
 */
export function resultLine(names: Record<Run, string>, sides: Side[], choices: Record<string, Choice | undefined>): string | null {
  if (!sides.length || sides.some((side) => choices[rowKey(side)] === undefined)) return null;
  const wins = new Map<string, Record<Run, number>>();
  const total: Record<Run, number> = { A: 0, B: 0 };
  for (const side of sides) {
    const winner: Run = choices[rowKey(side)] === "left" ? side.left : side.left === "A" ? "B" : "A";
    const view = wins.get(side.view) ?? { A: 0, B: 0 };
    view[winner]++;
    total[winner]++;
    wins.set(side.view, view);
  }
  const perView = [...wins].map(([view, won]) => `${view}: ${names.A} ${won.A}, ${names.B} ${won.B}`);
  return `Blind preference, ${sides.length} pair${sides.length === 1 ? "" : "s"} in ${wins.size} view${wins.size === 1 ? "" : "s"}: ${perView.join("; ")}. Total: ${names.A} ${total.A}, ${names.B} ${total.B}.`;
}

const runFile = z.object({
  views: z.array(z.object({
    id: viewId,
    renders: z.array(z.object({ file: z.string(), repeat: z.number().int().min(1).optional() })).default([]),
  })),
});

/** The renders of a run folder: view id, then repeat number, to the render's file. */
function readRun(dir: string): Map<string, Map<number, string>> {
  const file = join(dir, "run.json");
  if (!existsSync(file)) throw new Error(`${dir} is not a benchmark run folder: it has no run.json`);
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`${file} could not be read as JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  const parsed = runFile.safeParse(json);
  if (!parsed.success) throw new Error(`${file} is not a benchmark run: ${z.prettifyError(parsed.error)}`);
  const renders = new Map<string, Map<number, string>>();
  for (const view of parsed.data.views) {
    const byRepeat = new Map<number, string>();
    view.renders.forEach((render, i) => {
      const full = resolve(dir, render.file);
      if (!full.startsWith(dir + sep) || !existsSync(full)) throw new Error(`${file}: the render ${render.file} of ${view.id} is missing`);
      byRepeat.set(render.repeat ?? i + 1, full);
    });
    renders.set(view.id, byRepeat);
  }
  return renders;
}

const STYLE = `
  .pick { all: unset; cursor: pointer; display: block; border-radius: 8px; outline: 2px solid transparent; outline-offset: 3px; }
  .pick:focus-visible { outline-color: var(--ink-soft); }
  .pick[aria-pressed="true"] { outline-color: var(--accent); }
  .locked .pick { cursor: default; }
  .name { min-height: 1.45em; }
  #result { display: none; } #result.shown { display: block; }
  textarea { width: 100%; font: 13px/1.45 ui-monospace, monospace; padding: 8px; border: 1px solid var(--line); border-radius: 10px; }
`;

/** The page's script: records a choice per row and, after the last one, names the runs. */
const SCRIPT = (data: unknown) => `const data = ${jsonForScript(data)};
${rowKey.toString()}
${resultLine.toString()}
const choices = {};
const cell = (selector, key, side) => [...document.querySelectorAll(selector)].filter((e) => e.dataset.row === key && (!side || e.dataset.side === side));
for (const button of document.querySelectorAll(".pick")) {
  button.addEventListener("click", () => {
    if (document.body.classList.contains("locked")) return;
    const { row, side } = button.dataset;
    choices[row] = side;
    for (const other of cell(".pick", row)) other.setAttribute("aria-pressed", String(other === button));
    const line = resultLine(data.names, data.sides, choices);
    if (line === null) return;
    document.body.classList.add("locked");
    for (const side of data.sides) {
      const key = rowKey(side);
      cell(".name", key, "left")[0].textContent = data.names[side.left];
      cell(".name", key, "right")[0].textContent = data.names[side.left === "A" ? "B" : "A"];
    }
    document.querySelector("#line").value = line;
    document.querySelector("#result").classList.add("shown");
  });
}`;

/** The rows both runs have: every view and repeat number rendered in both, in run A's order. */
function commonRows(a: Map<string, Map<number, string>>, b: Map<string, Map<number, string>>): Row[] {
  return [...a].flatMap(([view, repeats]) => [...repeats.keys()].sort((x, y) => x - y).filter((repeat) => b.get(view)?.has(repeat)).map((repeat) => ({ view, repeat })));
}

/**
 * Writes the comparison page of two run folders into `outDir` (a new temporary folder by default),
 * with copies of the renders under neutral names, so neither the page nor its image paths name a run.
 */
export async function comparePage(runA: string, runB: string, opts: { random?: () => number; outDir?: string } = {}) {
  const dirs = { A: resolve(runA), B: resolve(runB) };
  if (dirs.A === dirs.B) throw new Error("compare two different run folders");
  const renders = { A: readRun(dirs.A), B: readRun(dirs.B) };
  const rows = commonRows(renders.A, renders.B);
  if (!rows.length) throw new Error("the two runs have no render of the same view and repeat number to compare");

  const sides = shuffleSides(rows, opts.random);
  const outDir = opts.outDir ?? mkdtempSync(join(tmpdir(), "renderism-compare-"));
  mkdirSync(join(outDir, "images"), { recursive: true });
  const sections = await Promise.all(sides.map(async (side, i) => {
    const key = escapeHtml(rowKey(side));
    const runs: Record<Choice, Run> = { left: side.left, right: side.left === "A" ? "B" : "A" };
    const figures = await Promise.all((["left", "right"] as const).map(async (position) => {
      const file = `images/${side.view}-${side.repeat}-${position}.jpg`;
      const from = renders[runs[position]].get(side.view)?.get(side.repeat);
      if (!from) throw new Error(`no render ${side.repeat} of ${side.view}`);
      copyFileSync(from, join(outDir, file));
      const size = await imageSize(from);
      return `<figure><button class="pick" type="button" data-row="${key}" data-side="${position}" aria-pressed="false" aria-label="Prefer the ${position} render of ${escapeHtml(side.view)}, pair ${side.repeat}">` +
        `<img src="${href(file)}" width="${size.width}" height="${size.height}" alt="" decoding="async"${i > 0 ? ' loading="lazy"' : ""}></button>` +
        `<figcaption class="name" data-row="${key}" data-side="${position}"></figcaption></figure>`;
    }));
    return `<section><h2>${escapeHtml(side.view)} <span class="meta figures">pair ${side.repeat}</span></h2><div class="row">${figures.join("")}</div></section>`;
  }));
  const body = `<h1>Which render is better?</h1>
<p class="meta">In each pair, click the render you prefer. The runs are named after the last choice.</p>
${sections.join("\n")}
<section id="result"><h2>Result</h2><textarea id="line" rows="3" readonly></textarea></section>`;
  const names = { A: basename(dirs.A), B: basename(dirs.B) };
  const file = join(outDir, "index.html");
  writeFileSync(file, page("Blind comparison", body, { style: STYLE, script: SCRIPT({ names, sides }) }));
  return { file, sides };
}

/** A run folder as given, or by its name under evals/results or evals/local/results. */
const runFolder = (arg: string) =>
  [arg, resolve(evalsDir, "results", arg), resolve(localDir(), "results", arg)].find((dir) => existsSync(dir)) ?? arg;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [a, b, ...rest] = process.argv.slice(2);
  if (!a || !b || rest.length) {
    console.error("usage: node evals/compare.ts <run folder A> <run folder B>");
    process.exit(1);
  }
  try {
    const { file } = await comparePage(runFolder(a), runFolder(b));
    console.log(`Open file://${file}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
