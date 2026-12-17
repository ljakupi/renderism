// The benchmark runner: renders the benchmark views on fixed inputs and keeps each run in its own folder.
//   node evals/run.ts [--views a,b] [--label name] [--repeat n] [--agent] [--dry] [--yes]
// Render mode (default) renders the frozen brief through the app's render job, no agent. --agent runs
// the whole agent flow on the fixture. Both cost money, and the estimate is shown and confirmed first;
// --dry writes the requests and calls nothing. Results go to evals/results/<date>-<label>/, or to
// evals/local/results/<date>-<label>/ when the run includes any of the owner's views.
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { DEFAULT_BUDGET_USD } from "@renderism/core";
import { ESTIMATED_PRICE_USD, IMAGE_MODEL, WORKING_SIZE } from "@renderism/ai";
import type { GenerateImage } from "@renderism/render";
import { agentMode, runAgentTurn, type RunAgent } from "./agent-mode.ts";
import { assertOwnerFolderIgnored, evalsDir, fixtureFile, loadBenchmark, type BenchmarkView } from "./benchmark.ts";
import { frozenRequest, renderMode } from "./render-mode.ts";
import { localDir } from "./seed.ts";
import { AGENT_USD_PER_VIEW, agentViewCount, estimateCost, parseRunArgs, plannedFixtures, plannedViews, usd, type RunOptions } from "./run-options.ts";
import { createRunFolder, gitCommit, writeBrowserCopy, writeRunFiles, type RunRecord, type ViewRecord } from "./run-output.ts";

export { loadBenchmark } from "./benchmark.ts";
export { estimateCost, parseRunArgs, type RunOptions } from "./run-options.ts";

export type RunDeps = {
  /** Where run folders of the committed views are made (default evals/results). A run with any of the owner's views always goes to evals/local/results. */
  resultsDir?: string;
  /** The clock for the folder's date and run.json. */
  now?: Date;
  log?: (line: string) => void;
  /** Asks the question about the cost; resolves true for a yes. */
  confirm?: (question: string) => Promise<boolean>;
  /** The image model client (default: the real one). */
  generate?: GenerateImage;
  /** One full agent turn (default: the real agent). */
  runAgent?: RunAgent;
  /** Point the data folder at `<run folder>/data`, so the owner's projects are untouched. The command line sets it; tests bring their own. */
  dataInRunFolder?: boolean;
};
export type RunResult = { dir?: string; run?: RunRecord };

/** Asks on the terminal. Input that ends without an answer (closed, or not a terminal with nothing to read) is a no. */
export async function askOnStdin(question: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const closed = new Promise<string>((resolve) => rl.once("close", () => resolve("")));
  try {
    return /^y(es)?$/i.test((await Promise.race([rl.question(question), closed])).trim());
  } catch {
    return false;
  } finally {
    rl.close();
  }
}

/** "$0.10 (2 renders at $0.05)" */
function costDetail(options: RunOptions, views: BenchmarkView[], estimate: number) {
  const times = options.repeat > 1 ? ` × ${options.repeat} repeats` : "";
  return options.agent
    ? `${usd(estimate)} (${plannedFixtures(options).length} agent run${times} on ${agentViewCount(options)} views at about ${usd(2 * AGENT_USD_PER_VIEW)} per two views)`
    : `${usd(estimate)} (${views.length} render${views.length === 1 ? "" : "s"}${times} at ${usd(ESTIMATED_PRICE_USD[WORKING_SIZE])})`;
}

/**
 * The most one agent run can spend: the agent's cap on its turn plus the budget of a new project, which its
 * renders draw on. The runner answers the agent's approval requests itself, so nothing else stops it sooner.
 */
async function agentRunMaximum(): Promise<{ turnCap: number; budget: number; total: number }> {
  const { TURN_CAP_USD } = await import("@renderism/agent");
  return { turnCap: TURN_CAP_USD, budget: DEFAULT_BUDGET_USD, total: TURN_CAP_USD + DEFAULT_BUDGET_USD };
}

/** Keys a paid run needs and does not have; checked before the question, so a yes is not wasted. */
function missingKeys(options: RunOptions, deps: RunDeps): string[] {
  const needed = options.agent ? (deps.runAgent ? [] : ["ANTHROPIC_API_KEY", "GEMINI_API_KEY"]) : deps.generate ? [] : ["GEMINI_API_KEY"];
  return needed.filter((key) => !process.env[key]);
}

/** Runs the benchmark: estimate, question, then the renders, the run folder and its files. */
export async function runBenchmark(options: RunOptions, deps: RunDeps = {}): Promise<RunResult> {
  const log = deps.log ?? console.log;
  const benchmark = loadBenchmark();
  const views = options.agent ? benchmark.filter((v) => options.views.includes(v.id)) : plannedViews(options, benchmark);
  for (const view of views) {
    if (!options.views.includes(view.id)) log(`${view.id} is rendered as well: the other views of its group take their reference crops from it.`);
  }
  if (views.some((v) => v.local)) assertOwnerFolderIgnored();
  const estimate = estimateCost(options, benchmark);

  if (options.dry) {
    log(`Dry run: the requests are written and nothing is called. A real run would cost about ${costDetail(options, views, estimate)}.`);
  } else {
    log(`Estimated cost: ${costDetail(options, views, estimate)}.`);
    // A render whose camera moved is made once more by itself, so a run can cost twice its estimate.
    let question = `Spend about ${usd(estimate)}, at most ${usd(2 * estimate)} if every render has to be made twice? [y/N] `;
    if (options.agent) {
      const perRun = await agentRunMaximum();
      const maximum = plannedFixtures(options, benchmark).length * options.repeat * perRun.total;
      log(`At most ${usd(maximum)}: per agent run, the agent's cap of ${usd(perRun.turnCap)} on its turn plus the project's budget of ${usd(perRun.budget)} for renders.`);
      question = `Spend about ${usd(estimate)}, at most ${usd(maximum)}? [y/N] `;
    }
    const missing = missingKeys(options, deps);
    if (missing.length) throw new Error(`${missing.join(" and ")} ${missing.length === 1 ? "is not set. Add it" : "are not set. Add them"} to .env.local in the repository folder.`);
    if (!options.yes && !(await (deps.confirm ?? askOnStdin)(question))) {
      log("Nothing was run.");
      return {};
    }
  }

  const now = deps.now ?? new Date();
  // A run with any of the owner's views stays out of git, dry runs included: their images are real designs.
  const resultsDir = views.some((v) => v.local) ? resolve(localDir(), "results") : deps.resultsDir ?? resolve(evalsDir, "results");
  const dir = createRunFolder(resultsDir, now, options.label);
  if (deps.dataInRunFolder) process.env.RENDERISM_DATA_DIR = join(dir, "data");
  const sources = new Map<string, { width: number; height: number }>();
  const records = new Map<string, ViewRecord>();
  for (const view of views) {
    const copy = await writeBrowserCopy(fixtureFile(view, view.source), dir, `sources/${view.id}.jpg`);
    sources.set(copy.file, copy);
    records.set(view.id, {
      id: view.id, fixture: view.fixture, kind: view.kind, hero: view.hero, source: copy.file,
      request: options.agent ? null : frozenRequest(view, benchmark), renders: [],
    });
  }
  const run: RunRecord = {
    label: options.label, mode: options.agent ? "agent" : "render", dry: options.dry, startedAt: now.toISOString(), commit: gitCommit(),
    imageModel: IMAGE_MODEL, workingSize: WORKING_SIZE, repeat: options.repeat, estimatedCostUsd: estimate, views: [...records.values()],
  };

  try {
    if (options.dry) return { dir, run };
    if (options.agent) {
      run.agentRuns = await agentMode(views, records, { dir, repeat: options.repeat, runAgent: deps.runAgent ?? runAgentTurn, log });
      run.agentCostUsd = run.agentRuns.reduce((sum, r) => sum + r.agentCostUsd, 0);
      run.imageCostUsd = run.agentRuns.reduce((sum, r) => sum + r.imageCostUsd, 0);
    } else {
      await renderMode(views, records, { dir, repeat: options.repeat, generate: deps.generate, log });
    }
    return { dir, run };
  } finally {
    // Also after a failure: what was rendered (and paid for) stays on record.
    writeRunFiles(dir, run, sources);
    log(`Wrote ${dir}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const envFile = resolve(evalsDir, "..", ".env.local");
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  try {
    const { run } = await runBenchmark(parseRunArgs(process.argv.slice(2)), { dataInRunFolder: true });
    const incomplete = run?.views.filter((v) => v.missing) ?? [];
    for (const view of incomplete) console.error(`${view.id}: ${view.missing}`);
    process.exit(incomplete.length ? 1 : 0);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
