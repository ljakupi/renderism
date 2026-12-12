import { eq } from "drizzle-orm";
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
