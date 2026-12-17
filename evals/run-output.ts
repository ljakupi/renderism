// What a benchmark run leaves behind: its own folder with browser-size JPEG copies, index.html and run.json.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { imageSize, writeWebCopy } from "@renderism/images";
import { evalsDir } from "./benchmark.ts";
import { escapeHtml, href, page } from "./html.ts";
import { usd } from "./run-options.ts";

/** No image a run writes is wider or taller than this: the folder is committed and opened in a browser. */
export const BROWSER_EDGE = 1600;

export type RenderRecord = {
  /** JPEG copy, relative to the run folder. */
  file: string;
  repeat: number;
  width: number;
  height: number;
  /** compareStructure score of the render against its source view. */
  structure: number;
  seconds: number;
  estimatedCostUsd: number;
  /** Agent mode: the request the chosen render was made from (stored when it was made), and what the agent wrote about it, one note to a line. */
  request?: string;
  notes?: string;
};
export type ViewRecord = {
  id: string; fixture: string; kind: string; hero: boolean;
  /** JPEG copy of the source view, relative to the run folder. */
  source: string;
  /** Render mode: the full request text sent to the image model (in agent mode it is per render). */
  request: string | null;
  renders: RenderRecord[];
  /** Why a view has fewer renders than expected. */
  missing?: string;
};
export type AgentRunRecord = {
  repeat: number; fixture: string; message: string; reply: string; errors: string[];
  /** What the agent asked to have approved; the runner said yes to each. */
  approvals: { title: string; detail: string }[];
  agentCostUsd: number; imageCostUsd: number;
};
export type RunRecord = {
  label: string;
  mode: "render" | "agent";
  dry: boolean;
  startedAt: string;
  commit: string;
  imageModel: string;
  workingSize: string;
  repeat: number;
  estimatedCostUsd: number;
  views: ViewRecord[];
  agentCostUsd?: number;
  imageCostUsd?: number;
  agentRuns?: AgentRunRecord[];
};

const localDate = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

/** Creates `<resultsDir>/<date>-<label>`, or `-2`, `-3`… when that exists: a run never writes into another run's folder. */
export function createRunFolder(resultsDir: string, date: Date, label: string): string {
  mkdirSync(resultsDir, { recursive: true });
  const base = `${localDate(date)}-${label}`;
  for (let n = 1; ; n++) {
    const dir = resolve(resultsDir, n === 1 ? base : `${base}-${n}`);
    try {
      mkdirSync(dir);
      return dir;
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
    }
  }
}

/** Writes a JPEG copy of an image, at most BROWSER_EDGE on each side, and returns its size. */
export async function writeBrowserCopy(from: string, runDir: string, relPath: string) {
  const out = join(runDir, relPath);
  mkdirSync(dirname(out), { recursive: true });
  await writeWebCopy(from, out, BROWSER_EDGE);
  const size = await imageSize(out);
  if (size.width > BROWSER_EDGE || size.height > BROWSER_EDGE) throw new Error(`${relPath} came out ${size.width}x${size.height} px, larger than ${BROWSER_EDGE} px`);
  return { file: relPath, ...size };
}

/** The commit the run was made from; `-dirty` when tracked files had changes. */
export function gitCommit(): string {
  try {
    const git = (...args: string[]) => execFileSync("git", args, { cwd: evalsDir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    const head = git("rev-parse", "HEAD");
    return git("status", "--porcelain", "--untracked-files=no") ? `${head}-dirty` : head;
  } catch {
    return "unknown (git rev-parse failed)";
  }
}

const image = (src: string, size: { width: number; height: number }, alt: string, lazy: boolean) =>
  `<img src="${href(src)}" width="${size.width}" height="${size.height}" alt="${escapeHtml(alt)}" decoding="async"${lazy ? ' loading="lazy"' : ""}>`;

function viewSection(view: ViewRecord, sources: Map<string, { width: number; height: number }>, index: number, dry: boolean) {
  const lazy = index > 0;
  const sourceSize = sources.get(view.source) ?? { width: 0, height: 0 };
  const renders = view.renders.map((render, i) => {
    const caption = [`Render ${i + 1}`, `structure ${render.structure.toFixed(2)}`, `${render.seconds} s`, usd(render.estimatedCostUsd)].join(" · ");
    return `<figure>${image(render.file, render, `${view.id}, render ${i + 1}`, lazy)}<figcaption class="figures">${escapeHtml(caption)}${render.notes ? `<br>${escapeHtml(render.notes).replaceAll("\n", "<br>")}` : ""}</figcaption></figure>`;
  });
  const empty = dry ? "Dry run: nothing was rendered." : view.missing ?? "No render.";
  const requests = view.request ? [view.request] : view.renders.flatMap((r) => (r.request ? [r.request] : []));
  return `<section>
<h2>${escapeHtml(view.id)} <span class="meta">${escapeHtml(view.kind)}${view.hero ? ", hero view" : ""}</span></h2>
<div class="row">
<figure>${image(view.source, sourceSize, `${view.id}, source view`, lazy)}<figcaption>Source view</figcaption></figure>
${renders.length ? renders.join("\n") : `<p class="meta">${escapeHtml(empty)}</p>`}
</div>
${requests.map((text, i) => `<details><summary>Request${requests.length > 1 ? ` ${i + 1}` : ""}</summary><pre>${escapeHtml(text)}</pre></details>`).join("\n")}
</section>`;
}

/** The contact sheet: for each view its source next to its renders, with their scores. */
export function indexHtml(run: RunRecord, sources: Map<string, { width: number; height: number }>): string {
  const facts = [
    run.mode === "agent" ? "full agent run" : "render mode", run.dry ? "dry run" : "", `started ${run.startedAt}`, `commit ${run.commit.replace(/^([0-9a-f]{12})[0-9a-f]*/, "$1")}`,
    run.imageModel, `${run.workingSize} renders`, `estimated ${usd(run.estimatedCostUsd)}`,
    run.agentCostUsd === undefined ? "" : `agent ${usd(run.agentCostUsd)}`, run.imageCostUsd === undefined ? "" : `images ${usd(run.imageCostUsd)}`,
  ].filter(Boolean);
  const body = `<h1>${escapeHtml(run.label)}</h1>
<p class="meta figures">${facts.map(escapeHtml).join(" · ")}</p>
${run.views.map((view, i) => viewSection(view, sources, i, run.dry)).join("\n")}`;
  return page(`Benchmark ${run.label}`, body);
}

export function writeRunFiles(dir: string, run: RunRecord, sources: Map<string, { width: number; height: number }>) {
  writeFileSync(join(dir, "run.json"), `${JSON.stringify(run, null, 2)}\n`);
  writeFileSync(join(dir, "index.html"), indexHtml(run, sources));
}
