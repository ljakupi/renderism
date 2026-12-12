import { eq, sql } from "drizzle-orm";
import { db, schema } from "./db/client.ts";
import { emitEvent } from "./events.ts";
import { newId, now } from "./ids.ts";
import { requireProject } from "./projects.ts";
import type { CostSummary } from "./types.ts";

export type CostEntry = { provider: "anthropic" | "gemini" | "higgsfield"; kind: string; amountUsd: number; meta?: Record<string, unknown> };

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

export function addCost(projectId: string, entry: CostEntry): CostSummary {
  if (!(entry.amountUsd >= 0)) throw new Error("cost must be a non-negative number");
  db().insert(schema.costLedger).values({
    id: newId(), projectId, provider: entry.provider, kind: entry.kind,
    amountUsd: entry.amountUsd, meta: JSON.stringify(entry.meta ?? {}), createdAt: now(),
  }).run();
  const cost = costSummary(projectId);
  emitEvent(projectId, { type: "cost.updated", cost });
  return cost;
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
