import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "./db/client.ts";
import { now } from "./ids.ts";

export const getAgentSessionId = (projectId: string): string | undefined =>
  db().select().from(schema.agentSessions).where(eq(schema.agentSessions.projectId, projectId)).get()?.sessionId;

export function setAgentSessionId(projectId: string, sessionId: string) {
  db().insert(schema.agentSessions).values({ projectId, sessionId, updatedAt: now() })
    .onConflictDoUpdate({ target: schema.agentSessions.projectId, set: { sessionId, updatedAt: now() } }).run();
}

export const clearAgentSession = (projectId: string) =>
  db().delete(schema.agentSessions).where(eq(schema.agentSessions.projectId, projectId)).run();

/** A total of zero is what the SDK reports for a run that failed, not a total. */
const runningTotal = z.number().positive().optional().catch(undefined);

/**
 * The SDK's running total (USD) after the last recorded turn of a conversation. Undefined when that
 * turn left none (it was stopped or it failed) and when no turn is recorded.
 */
export function lastSdkRunningTotal(projectId: string, conversationId: string): number | undefined {
  const { costLedger } = schema;
  const row = db()
    .select({ total: sql<unknown>`json_extract(${costLedger.meta}, '$.sdkRunningTotalUsd')` })
    .from(costLedger)
    .where(and(
      eq(costLedger.projectId, projectId), eq(costLedger.kind, "agent_turn"),
      sql`json_extract(${costLedger.meta}, '$.conversationId') = ${conversationId}`,
    ))
    // rowid breaks ties between rows stored in the same millisecond, in the order they were written.
    .orderBy(desc(costLedger.createdAt), sql`rowid desc`)
    .get();
  return runningTotal.parse(row?.total);
}
