// The performance check of issue #55: seeds the heavy project, measures the budget on the production
// build in Chromium and ends with a failing exit code when it is exceeded. Free: nothing here calls a
// model (app.ts). Run by hand, it needs the browser the browser tests use:
//   corepack pnpm --filter @renderism/web test:perf
// Options: --runs <n> (default 5; the middle figure counts), --no-build (measure the build that is there).
import { rmSync } from "node:fs";
import { loadavg } from "node:os";
import { parseArgs } from "node:util";
import { buildApp, isPaidService, outsideConnections, prepareWorkplace, removeThumbnails, seedHeavyProject, startApp } from "./app.ts";
import { FIGURES, judge, type Figure, type Measured } from "./budget.ts";
import { openBrowser, visit, type Extra, type Visit } from "./measure.ts";

const DEFAULT_PORT = 3455;

/** Figures that have to be zero are the worst of all visits; times are the middle one, since anything else on the Mac adds to them. */
const ZERO_ITEMS: readonly Figure[] = ["viewerSwapShift", "galleryLayoutShift", "chatEventStrayRenders", "progressEventStrayRenders"];

const median = (values: readonly number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? Number.NaN;
const shown = (value: number) => String(Number(value.toFixed(4)));
const load = () => (loadavg()[0] ?? 0).toFixed(0);

function summarise(visits: readonly Visit[]): Measured {
  const figure = (item: Figure) => {
    const values = visits.map((one) => one.figures[item]);
    return ZERO_ITEMS.includes(item) ? Math.max(...values) : median(values);
  };
  const figures = Object.fromEntries(FIGURES.map((item) => [item, figure(item)])) as Record<Figure, number>;
  return { ...figures, galleryImages: visits.flatMap((one) => one.images) };
}

function readOptions() {
  const { values } = parseArgs({ options: { runs: { type: "string", default: "5" }, "no-build": { type: "boolean", default: false } } });
  const runs = Number(values.runs);
  if (!Number.isInteger(runs) || runs < 1) throw new Error("--runs takes a whole number from 1.");
  const port = Number(process.env.RENDERISM_PERF_PORT ?? DEFAULT_PORT);
  return { runs, build: !values["no-build"], port };
}

async function measureVisits(workplace: ReturnType<typeof prepareWorkplace>, { runs, port }: { runs: number; port: number }): Promise<Visit[]> {
  console.log("Seeding the heavy project");
  const projectId = seedHeavyProject(workplace);
  const app = await startApp(workplace, port);
  try {
    const browser = await openBrowser();
    try {
      const visits: Visit[] = [];
      for (let run = 1; run <= runs; run++) {
        // Each visit is the first one: the small pictures of the gallery have to be made while it waits.
        removeThumbnails(workplace, projectId);
        const one = await visit(browser, `${app.url}/projects/${projectId}`);
        visits.push(one);
        const figures = { ...one.figures, ...one.extra };
        console.log(`Visit ${run} (load ${load()}): ${Object.entries(figures).map(([name, value]) => `${name} ${shown(value)}`).join(", ")}`);
      }
      return visits;
    } finally {
      await browser.close();
    }
  } finally {
    await app.stop();
  }
}

function report(visits: readonly Visit[]): boolean {
  const verdict = judge(summarise(visits));
  console.log("\nBudget");
  for (const { item, passed, figure, limit } of verdict.items) console.log(`  ${passed ? "ok  " : "OVER"} ${item.padEnd(26)} ${shown(figure)} (at most ${limit})`);
  console.log("Also measured");
  for (const key of Object.keys(visits[0]?.extra ?? {}) as (keyof Extra)[]) console.log(`       ${key.padEnd(26)} ${shown(median(visits.map((one) => one.extra[key])))}`);
  const strays = visits.at(-1)?.strays ?? {};
  for (const [place, count] of Object.entries(strays)) console.log(`       rendered again by ${place}: ${count}`);
  const shifted = [...new Set(visits.flatMap((one) => one.shifted))];
  if (shifted.length) console.log(`       moved while the gallery loaded: ${shifted.join(", ")}`);
  return verdict.passed;
}

const options = readOptions();
const workplace = prepareWorkplace();
try {
  if (options.build) {
    console.log("Building the app");
    buildApp(workplace);
  }
  const visits = await measureVisits(workplace, options);
  const within = report(visits);
  const outside = outsideConnections(workplace);
  const paid = outside.filter(isPaidService);
  // Next.js itself asks registry.npmjs.org about a newer compiler while it builds.
  console.log(`Connections outside this machine: ${outside.length ? `refused, to ${outside.join(", ")}` : "none tried"}`);
  if (paid.length) console.log(`The app tried to reach a paid service: ${paid.join(", ")}. The check fails, whatever the figures.`);
  console.log(within ? "The app is within its performance budget." : "The app is over its performance budget.");
  process.exitCode = within && paid.length === 0 ? 0 : 1;
} finally {
  rmSync(workplace.dir, { recursive: true, force: true, maxRetries: 5 });
}
