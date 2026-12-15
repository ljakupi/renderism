import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "./db/client.ts";
import { emitEvent } from "./events.ts";
import { newId, now } from "./ids.ts";
import { requireProject } from "./projects.ts";
import { requestHistory } from "./request-history.ts";
import { refreshClosedTurn } from "./turn-spending.ts";
import type { CostSummary } from "./types.ts";

export type CostEntry = {
  provider: "anthropic" | "gemini" | "higgsfield";
  kind: string;
  amountUsd: number;
  meta?: Record<string, unknown>;
  /** The request it belongs to: the id of the user's message that started the turn. */
  turnId?: string;
  /** The image of the view it was for, as in a render's meta.source. */
  view?: string;
};

export function costSummary(projectId: string): CostSummary {
  const project = requireProject(projectId);
  const row = db()
    .select({ total: sql<number>`coalesce(sum(${schema.costLedger.amountUsd}), 0)` })
    .from(schema.costLedger)
    .where(eq(schema.costLedger.projectId, projectId))
    .get();
  const spentUsd = row?.total ?? 0;
  return { spentUsd, budgetUsd: project.budgetUsd, remainingUsd: Math.max(0, project.budgetUsd - spentUsd) };
}

/** What all projects together have spent, in USD. */
export function totalSpentUsd(): number {
  return db().select({ total: sql<number>`coalesce(sum(${schema.costLedger.amountUsd}), 0)` }).from(schema.costLedger).get()?.total ?? 0;
}

function insertCost(projectId: string, entry: CostEntry) {
  db().insert(schema.costLedger).values({
    id: newId(), projectId, provider: entry.provider, kind: entry.kind, amountUsd: entry.amountUsd,
    meta: JSON.stringify(entry.meta ?? {}), turnId: entry.turnId ?? null, view: entry.view ?? null, createdAt: now(),
  }).run();
}

function announceCost(projectId: string): CostSummary {
  const cost = costSummary(projectId);
  emitEvent(projectId, { type: "cost.updated", cost });
  return cost;
}

function assertAmount(amountUsd: number) {
  if (!(amountUsd >= 0)) throw new Error("cost must be a non-negative number");
}

export function addCost(projectId: string, entry: CostEntry): CostSummary {
  assertAmount(entry.amountUsd);
  insertCost(projectId, entry);
  // An image can be charged after its turn was stopped: the line under the reply then says so too.
  if (entry.turnId) refreshClosedTurn(projectId, entry.turnId);
  return announceCost(projectId);
}

/**
 * Record what the assistant's work in one turn has cost so far. A turn has one ledger row, made by
 * the first call and updated by the later ones, so its cost is there once however the turn ends.
 * `running` marks it as not yet settled; a restart of the app takes that mark away.
 */
export function recordTurnCost(projectId: string, turnId: string, turn: { amountUsd: number; running: boolean; meta: Record<string, unknown> }): CostSummary {
  assertAmount(turn.amountUsd);
  const { costLedger } = schema;
  const meta = turn.running ? { ...turn.meta, running: true } : turn.meta;
  const updated = db().update(costLedger).set({ amountUsd: turn.amountUsd, meta: JSON.stringify(meta) })
    .where(and(eq(costLedger.projectId, projectId), eq(costLedger.turnId, turnId), eq(costLedger.kind, "agent_turn"))).run();
  if (updated.changes === 0) insertCost(projectId, { provider: "anthropic", kind: "agent_turn", amountUsd: turn.amountUsd, meta, turnId });
  if (!turn.running) emitEvent(projectId, { type: "estimates.updated", requestHistory: requestHistory() });
  return announceCost(projectId);
}

export type BudgetDecision = { allowed: true; remainingUsd: number } | { allowed: false; remainingUsd: number; reason: string };

/** Would spending `estimateUsd` more keep the project inside its budget? */
export function checkBudget(projectId: string, estimateUsd: number): BudgetDecision {
  const { remainingUsd, budgetUsd } = costSummary(projectId);
  if (estimateUsd <= remainingUsd) return { allowed: true, remainingUsd };
  return {
    allowed: false,
    remainingUsd,
    reason: `This step is estimated at $${estimateUsd.toFixed(2)} but only $${remainingUsd.toFixed(2)} of the $${budgetUsd.toFixed(2)} project budget is left.`,
  };
}
