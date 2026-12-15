// What this installation's own requests have cost, to say what the next one will.
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "./db/client.ts";
import { estimateFrom, type RequestEstimate, type RequestHistory } from "./estimates.ts";

/** Fewer similar requests than this are no basis for an estimate. */
const ENOUGH_REQUESTS = 5;

/** The value below which `share` of the sorted values lie; between two values it is worked out in proportion. */
function quantile(sorted: readonly number[], share: number): number {
  const place = (sorted.length - 1) * share;
  const below = sorted[Math.floor(place)] ?? 0;
  const above = sorted[Math.ceil(place)] ?? below;
  return below + (above - below) * (place - Math.floor(place));
}

/**
 * The requests of every project that ran to their end, by how many different views they rendered:
 * the median of what they cost, and the range that the middle half of them lies in. A request that
 * is running, was stopped, failed or ended early is left out: it cost less than the work it was asked for.
 */
export function requestHistory(): RequestHistory {
  const { costLedger } = schema;
  const finished = db().select({ turnId: costLedger.turnId }).from(costLedger)
    .where(and(
      eq(costLedger.kind, "agent_turn"),
      sql`json_extract(${costLedger.meta}, '$.subtype') = 'success'`,
      sql`json_extract(${costLedger.meta}, '$.failed') is null`,
    ));
  const requests = db()
    .select({
      views: sql<number>`count(distinct case when ${costLedger.kind} = 'render' then ${costLedger.view} end)`,
      usd: sql<number>`sum(${costLedger.amountUsd})`,
    })
    .from(costLedger).where(inArray(costLedger.turnId, finished)).groupBy(costLedger.turnId).all();

  const costs = new Map<number, number[]>();
  for (const { views, usd } of requests) {
    if (views > 0) costs.set(views, [...(costs.get(views) ?? []), usd]);
  }
  return Object.fromEntries([...costs].filter(([, list]) => list.length >= ENOUGH_REQUESTS).map(([views, list]): [number, RequestEstimate] => {
    const sorted = list.sort((a, b) => a - b);
    return [views, { lowUsd: quantile(sorted, 0.25), usd: quantile(sorted, 0.5), highUsd: quantile(sorted, 0.75), basis: "history" }];
  }));
}

/** What a request that renders `views` views is expected to cost, from this installation's history once there is enough. */
export const estimateRequest = (views: number): RequestEstimate => estimateFrom(requestHistory(), views);
