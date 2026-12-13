// Agent mode: the whole agent flow on a seeded fixture, and the renders the agent chose.
import { basename } from "node:path";
import {
  db, deleteInput, getJob, listArtifacts, listInputs, listMessages, requireProject, resolveInProject, schema, type Artifact,
} from "@renderism/core";
import { ESTIMATED_PRICE_USD, WORKING_SIZE, renderViewPayload } from "@renderism/render";
import { z } from "zod";
import type { BenchmarkView } from "./benchmark.ts";
import { requestText } from "./render-mode.ts";
import { usd } from "./run-options.ts";
import { writeBrowserCopy, type AgentRunRecord, type RenderRecord, type ViewRecord } from "./run-output.ts";
import { seedFixture } from "./seed.ts";

/** One full agent turn on a project; resolves when the turn is over. */
export type RunAgent = (projectId: string, message: string) => Promise<void>;

export const AGENT_MESSAGE = "This is a building I designed for my client. I want photoreal renders of these views, in the style of my reference images.";

export const runAgentTurn: RunAgent = async (projectId, message) => {
  const { startAgentTurn } = await import("@renderism/agent");
  await startAgentTurn(projectId, message).done;
};

const renderMeta = z.object({
  size: z.string(),
  structure: z.number(),
  seconds: z.number().default(0),
  caveats: z.string().optional(),
});

/** What the project's ledger holds, split into the agent's own cost and the image model's. */
function ledgerCosts(projectId: string) {
  const rows = db().select().from(schema.costLedger).all().filter((row) => row.projectId === projectId);
  const sum = (provider: string) => rows.filter((row) => row.provider === provider).reduce((total, row) => total + row.amountUsd, 0);
  return { agentCostUsd: sum("anthropic"), imageCostUsd: sum("gemini") };
}

/** The request of a render the agent made, rebuilt from its job and the project's brief as it stood at the end of the run. */
function agentRequest(projectId: string, artifact: Artifact): string | undefined {
  const job = artifact.jobId ? getJob(artifact.jobId) : undefined;
  const payload = renderViewPayload.safeParse(job?.payload);
  if (!payload.success) return undefined;
  const project = requireProject(projectId);
  return requestText({
    scene: project.briefScene, look: project.briefLook, viewNotes: payload.data.viewNotes, source: payload.data.source,
    styleReferences: payload.data.styleReferences, crops: payload.data.samples, fix: payload.data.fix?.problems,
  });
}

/** The render the agent chose for a source view, copied into the run folder; throws if it is not at working size. */
async function chosenRender(projectId: string, source: string, file: string, repeat: number, dir: string): Promise<RenderRecord | undefined> {
  const artifact = listArtifacts(projectId, 1000).find((a) => a.kind === "render" && a.meta.source === source && a.meta.final === true);
  if (!artifact) return undefined;
  const meta = renderMeta.parse(artifact.meta);
  if (meta.size !== WORKING_SIZE) throw new Error(`the agent's render ${artifact.relPath} is ${meta.size}, not ${WORKING_SIZE}`);
  const copy = await writeBrowserCopy(resolveInProject(projectId, artifact.relPath), dir, file);
  const request = agentRequest(projectId, artifact);
  return {
    ...copy, repeat, structure: meta.structure, seconds: meta.seconds, estimatedCostUsd: ESTIMATED_PRICE_USD[WORKING_SIZE],
    ...(request ? { request } : {}), ...(meta.caveats ? { notes: meta.caveats } : {}),
  };
}

/**
 * One agent run per fixture and repeat, each on a fresh project seeded from the fixture with
 * only the chosen views. Records the render the agent chose per view and the run's costs.
 */
export async function agentMode(
  views: BenchmarkView[], records: Map<string, ViewRecord>,
  ctx: { dir: string; repeat: number; runAgent: RunAgent; log: (line: string) => void },
): Promise<AgentRunRecord[]> {
  const runs: AgentRunRecord[] = [];
  const fixtures = [...new Set(views.map((v) => v.fixture))];
  for (let repeat = 1; repeat <= ctx.repeat; repeat++) {
    for (const fixture of fixtures) {
      const chosen = views.filter((v) => v.fixture === fixture);
      const projectId = seedFixture(fixture);
      const sources = new Map<string, string>(); // view id -> input path
      for (const input of listInputs(projectId).filter((i) => i.kind === "snapshot")) {
        const view = chosen.find((v) => basename(v.source) === input.filename);
        if (view) sources.set(view.id, input.relPath);
        else deleteInput(input.id);
      }

      ctx.log(`agent run ${repeat} of ${ctx.repeat} on ${fixture} (${chosen.map((v) => v.id).join(", ")})`);
      await ctx.runAgent(projectId, AGENT_MESSAGE);

      const messages = listMessages(projectId);
      const texts = (role: string, kind: string) =>
        messages.filter((m) => m.role === role && m.kind === kind).map((m) => m.data.text).filter((t): t is string => typeof t === "string");
      const costs = ledgerCosts(projectId);
      runs.push({ repeat, fixture, message: AGENT_MESSAGE, reply: texts("assistant", "text").at(-1) ?? "", errors: texts("system", "error"), ...costs });
      ctx.log(`  agent ${usd(costs.agentCostUsd)}, images ${usd(costs.imageCostUsd)}`);

      for (const view of chosen) {
        const record = records.get(view.id);
        const source = sources.get(view.id);
        if (!record) throw new Error(`no record for the view ${view.id}`);
        const render = source ? await chosenRender(projectId, source, `renders/${view.id}-${repeat}.jpg`, repeat, ctx.dir) : undefined;
        if (render) record.renders.push(render);
        else record.missing = [record.missing, `agent run ${repeat}: no chosen render`].filter(Boolean).join("; ");
      }
    }
  }
  return runs;
}
