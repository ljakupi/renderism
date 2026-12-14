import { asc, eq, sql } from "drizzle-orm";
import { db, schema } from "./db/client.ts";
import { emitEvent } from "./events.ts";
import { newId, now } from "./ids.ts";
import type { ChatMessage } from "./types.ts";

const fromRow = (row: typeof schema.messages.$inferSelect): ChatMessage =>
  ({ ...row, data: JSON.parse(row.data) }) as ChatMessage;

export function addMessage(m: Pick<ChatMessage, "projectId" | "role" | "kind" | "data"> & { id?: string }): ChatMessage {
  const message: ChatMessage = { id: m.id ?? newId(), projectId: m.projectId, role: m.role, kind: m.kind, data: m.data, createdAt: now() };
  db().insert(schema.messages).values({ ...message, data: JSON.stringify(message.data) }).run();
  emitEvent(m.projectId, { type: "message.created", message });
  return message;
}

export function updateMessage(id: string, data: Record<string, any>): ChatMessage | undefined {
  const row = db().select().from(schema.messages).where(eq(schema.messages.id, id)).get();
  if (!row) return undefined;
  const merged = { ...JSON.parse(row.data), ...data };
  db().update(schema.messages).set({ data: JSON.stringify(merged) }).where(eq(schema.messages.id, id)).run();
  const message = fromRow({ ...row, data: JSON.stringify(merged) });
  emitEvent(row.projectId, { type: "message.updated", message });
  return message;
}

export const listMessages = (projectId: string): ChatMessage[] =>
  db().select().from(schema.messages).where(eq(schema.messages.projectId, projectId))
    // rowid breaks ties between messages stored in the same millisecond, in the order they were written.
    .orderBy(asc(schema.messages.createdAt), sql`rowid`).all().map(fromRow);
