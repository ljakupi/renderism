// Command-line options of the benchmark runner, the views a run renders, and what it is estimated to cost.
import { ESTIMATED_PRICE_USD, WORKING_SIZE } from "@renderism/render";
import { groupOf, loadBenchmark, type BenchmarkView } from "./benchmark.ts";
import { readFixture } from "./seed.ts";

export type RunOptions = {
  /** Ids of the chosen benchmark views. */
  views: string[];
  /** Names the run folder: `<date>-<label>`. */
  label: string;
  repeat: number;
  /** Write the requests and call nothing. */
  dry: boolean;
  /** Skip the question about the cost. */
  yes: boolean;
  /** Run the whole agent flow instead of rendering the frozen brief. */
  agent: boolean;
};

/**
 * About what a full agent run costs per view of the fixture (brief, renders and checks, renders included):
 * $1.20 for two views. An estimate until #21 has measured it.
 */
export const AGENT_USD_PER_VIEW = 0.6;
/** More repeats than this is a mistake on the command line, not a benchmark. */
export const MAX_REPEAT = 20;
const LABEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$/;

export const USAGE = `usage: node evals/run.ts [--views a,b] [--label name] [--repeat n] [--agent] [--dry] [--yes]
  --views   benchmark views to run, separated by commas (default: all)
  --label   name of the run, used in its folder name: letters, digits, . _ - (default: render or agent)
  --repeat  renders (or agent runs) per view, a whole number from 1 to ${MAX_REPEAT} (default: 1)
  --agent   run the whole agent flow on each chosen view's fixture (all its views) instead of the frozen brief
  --dry     write the requests and call nothing
  --yes     do not ask about the cost`;

/** Reads the command line. Throws a message that says what was wrong and what is allowed. */
export function parseRunArgs(argv: string[], benchmark: BenchmarkView[] = loadBenchmark()): RunOptions {
  const known = benchmark.map((v) => v.id);
  const options: Omit<RunOptions, "label"> & { label?: string } = { views: known, repeat: 1, dry: false, yes: false, agent: false };
  const valueOf = (flag: string, i: number, what: string) => {
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`${flag} needs ${what}\n${USAGE}`);
    return value;
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "--views": {
        const views = [...new Set(valueOf(arg, i++, "a list of view ids separated by commas").split(",").map((v) => v.trim()).filter(Boolean))];
        const unknown = views.filter((v) => !known.includes(v));
        if (!views.length || unknown.length) {
          throw new Error(`--views: unknown view${unknown.length === 1 ? "" : "s"} ${unknown.map((v) => `"${v}"`).join(", ") || "(none given)"}; the benchmark views are ${known.join(", ")}`);
        }
        options.views = views;
        break;
      }
      case "--label": {
        const label = argv[i + 1];
        if (label === undefined || !LABEL.test(label)) {
          throw new Error(`--label needs a plain folder name of up to 60 letters, digits, dots, dashes and underscores, starting with a letter or digit; got ${JSON.stringify(label ?? null)}`);
        }
        options.label = label;
        i++;
        break;
      }
      case "--repeat": {
        const value = argv[i + 1] ?? "";
        const repeat = /^\d+$/.test(value) ? Number(value) : NaN;
        if (!(repeat >= 1 && repeat <= MAX_REPEAT)) throw new Error(`--repeat needs a whole number from 1 to ${MAX_REPEAT}; got ${JSON.stringify(argv[i + 1] ?? null)}`);
        options.repeat = repeat;
        i++;
        break;
      }
      case "--dry": options.dry = true; break;
      case "--yes": options.yes = true; break;
      case "--agent": options.agent = true; break;
      default: throw new Error(`unknown option ${arg}\n${USAGE}`);
    }
  }
  return { ...options, label: options.label ?? [options.agent ? "agent" : "render", options.dry && "dry"].filter(Boolean).join("-") };
}

/**
 * The views a render-mode run renders, in order: per group the hero first, then the others.
 * A chosen view that takes reference crops brings its group's hero along, since the crops are cut from it.
 */
export function plannedViews(options: Pick<RunOptions, "views">, benchmark: BenchmarkView[] = loadBenchmark()): BenchmarkView[] {
  const chosen = benchmark.filter((v) => options.views.includes(v.id));
  const needsHero = new Set(chosen.filter((v) => v.brief.crops.length).map(groupOf));
  const included = benchmark.filter((v) => options.views.includes(v.id) || (v.hero && needsHero.has(groupOf(v))));
  const groups = [...new Set(included.map(groupOf))];
  return groups.flatMap((group) => included.filter((v) => groupOf(v) === group).sort((a, b) => Number(b.hero) - Number(a.hero)));
}

/** Fixtures an agent-mode run works on: one agent run per fixture and repeat. */
export const plannedFixtures = (options: Pick<RunOptions, "views">, benchmark: BenchmarkView[] = loadBenchmark()) =>
  [...new Set(benchmark.filter((v) => options.views.includes(v.id)).map((v) => v.fixture))];

/** Views the agent works on in one agent-mode run: every view of each fixture, chosen or not. */
export const agentViewCount = (options: Pick<RunOptions, "views">, benchmark: BenchmarkView[] = loadBenchmark()) =>
  plannedFixtures(options, benchmark).reduce((count, fixture) => count + readFixture(fixture).fixture.inputs.filter((i) => i.kind === "snapshot").length, 0);

/** Estimated cost in USD: renders at the working-size price, or about $1.20 per two views the agent works on. */
export function estimateCost(options: RunOptions, benchmark: BenchmarkView[] = loadBenchmark()): number {
  if (options.agent) return agentViewCount(options, benchmark) * options.repeat * AGENT_USD_PER_VIEW;
  return plannedViews(options, benchmark).length * options.repeat * ESTIMATED_PRICE_USD[WORKING_SIZE];
}

export const usd = (amount: number) => `$${amount.toFixed(2)}`;
