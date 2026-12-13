// Render mode: the frozen brief through the app's own render job, hero view first, no agent.
import { basename } from "node:path";
import { listInputs, resolveInProject, updateProject } from "@renderism/core";
import {
  ESTIMATED_PRICE_USD, WORKING_SIZE, buildRenderText, generateImage, registerRenderJobs, renderView, type GenerateImage,
} from "@renderism/render";
import { groupOf, type BenchmarkView } from "./benchmark.ts";
import { usd } from "./run-options.ts";
import { writeBrowserCopy, type ViewRecord } from "./run-output.ts";
import { seedFixture } from "./seed.ts";

export type RequestInput = {
  scene: string; look: string; viewNotes: string;
  /** The source view, the first image of every request. */
  source: string;
  styleReferences: string[];
  crops: { from: string; box: readonly number[]; what: string }[];
  fix?: string;
};

/**
 * The full request as the image model receives it: the text blocks of `buildRenderText`,
 * with a line in brackets where each image goes.
 */
export function requestText(r: RequestInput): string {
  const text = buildRenderText({
    scene: r.scene, look: r.look, viewNotes: r.viewNotes, styleReferences: r.styleReferences.length, samples: r.crops.map((c) => c.what), fixProblems: r.fix,
  });
  return [
    text.main, `[IMAGE 1: the source view ${r.source}]`,
    text.style, ...r.styleReferences.map((ref) => `[style reference ${ref}]`),
    text.samples, ...r.crops.map((c, i) => `[reference crop ${i + 1}: box ${c.box.join(", ")} of ${c.from}]`),
    text.fix, text.fix && "[the previous attempt]",
  ].filter(Boolean).join("\n\n");
}

const heroOf = (view: BenchmarkView, views: BenchmarkView[]) => views.find((v) => v.hero && groupOf(v) === groupOf(view));

/** The request of a view of the frozen brief; its reference crops are named after the hero view they are cut from. */
export function frozenRequest(view: BenchmarkView, views: BenchmarkView[]): string {
  const hero = heroOf(view, views)?.id ?? "the hero view";
  return requestText({
    ...view.brief, source: view.source, crops: view.brief.crops.map((c) => ({ ...c, from: `this run's render of ${hero}` })),
  });
}

/** Every render the benchmark makes is at working size; anything else stops the run before it is paid for. */
const atWorkingSize = (generate: GenerateImage): GenerateImage => (parts, opts = {}) => {
  if (opts.size !== WORKING_SIZE) throw new Error(`The benchmark renders at ${WORKING_SIZE} only; a render was requested at ${opts.size ?? "the default size"}.`);
  return generate(parts, opts);
};

/** A project per group, seeded from its fixture, with the group's frozen brief. */
function seedGroup(view: BenchmarkView) {
  const projectId = seedFixture(view.fixture);
  updateProject(projectId, { briefScene: view.brief.scene, briefLook: view.brief.look, briefViews: view.brief.viewMap });
  const inputs = listInputs(projectId);
  const input = (file: string) => {
    const found = inputs.filter((i) => i.filename === basename(file));
    if (found.length !== 1) throw new Error(`the fixture "${view.fixture}" should hold exactly one file named ${basename(file)}; found ${found.length}`);
    return found[0]!.relPath;
  };
  return { projectId, input, styleReferences: view.brief.styleReferences.map(input) };
}

/**
 * Renders the views (already in order, heroes first) `repeat` times. A render that fails is
 * recorded on its view and the run goes on; the other views of a group need its hero render.
 */
export async function renderMode(
  views: BenchmarkView[], records: Map<string, ViewRecord>,
  ctx: { dir: string; repeat: number; generate?: GenerateImage; log: (line: string) => void },
) {
  registerRenderJobs({ generate: atWorkingSize(ctx.generate ?? generateImage) });
  const groups = new Map<string, ReturnType<typeof seedGroup>>();
  const price = ESTIMATED_PRICE_USD[WORKING_SIZE];

  for (let repeat = 1; repeat <= ctx.repeat; repeat++) {
    const heroRenders = new Map<string, string>(); // group -> render path in its project
    for (const view of views) {
      const record = records.get(view.id);
      if (!record) throw new Error(`no record for the view ${view.id}`);
      const fail = (why: string) => {
        record.missing = [record.missing, `render ${repeat}: ${why}`].filter(Boolean).join("; ");
        ctx.log(`${view.id} render ${repeat} failed: ${why}`);
      };
      try {
        const group = groups.get(groupOf(view)) ?? seedGroup(view);
        groups.set(groupOf(view), group);
        const hero = heroRenders.get(groupOf(view));
        if (view.brief.crops.length && !hero) {
          fail(`no render of ${heroOf(view, views)?.id ?? "the hero view"} to cut the reference crops from`);
          continue;
        }
        ctx.log(`rendering ${view.id} (${repeat} of ${ctx.repeat})`);
        const result = await renderView(group.projectId, {
          source: group.input(view.source), viewNotes: view.brief.viewNotes, styleReferences: group.styleReferences,
          samples: view.brief.crops.map((c) => ({ from: hero ?? "", box: [...c.box], what: c.what })), label: view.id,
        });
        if (view.hero) heroRenders.set(groupOf(view), result.relPath);
        const copy = await writeBrowserCopy(resolveInProject(group.projectId, result.relPath), ctx.dir, `renders/${view.id}-${repeat}.jpg`);
        record.renders.push({ ...copy, repeat, structure: result.structure.score, seconds: result.seconds, estimatedCostUsd: price });
        ctx.log(`  structure ${result.structure.score.toFixed(2)}, ${result.seconds} s, ${usd(price)}`);
      } catch (error) {
        fail(error instanceof Error ? error.message : String(error));
      }
    }
  }
}
