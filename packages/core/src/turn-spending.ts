// What one request of the user (a turn of the assistant) has cost, from its rows in the cost ledger.
import { and, asc, eq, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "./db/client.ts";
import { addMessage, updateMessage } from "./messages.ts";
import type { ChatMessage } from "./types.ts";

/** What a set of charges adds up to. */
export type Spent = {
  assistantUsd: number;
  images: number;
  /** 4K versions included. */
  imagesUsd: number;
  totalUsd: number;
  /** The part of the total that is only an estimate: the service did not report what the image used. */
  estimatedUsd: number;
};

/** One request: what was asked, when, and what it has cost. */
export type RequestSpending = Spent & { turnId: string; text: string; at: number; running: boolean };

const chargeMeta = z.object({ estimated: z.boolean().optional().catch(undefined), running: z.boolean().optional().catch(undefined) }).catch({});
/** A row's meta that is not JSON says nothing about the charge, which counts all the same. */
function readMeta(json: string) {
  try {
    return chargeMeta.parse(JSON.parse(json));
  } catch {
    return {};
  }
}

type Row = typeof schema.costLedger.$inferSelect;
/** One row of the ledger, as the overview reads it. */
export type Charge = Pick<Row, "kind" | "amountUsd" | "turnId" | "view" | "createdAt"> & { byAssistant: boolean; estimated: boolean; running: boolean };

/** A project's charges, oldest first; with `only`, those it selects. */
export function charges(projectId: string, only?: SQL): Charge[] {
  return db().select().from(schema.costLedger).where(and(eq(schema.costLedger.projectId, projectId), only))
    .orderBy(asc(schema.costLedger.createdAt), sql`rowid`).all()
    .map(({ kind, amountUsd, turnId, view, createdAt, provider, meta }) => {
      const { estimated = false, running = false } = readMeta(meta);
      return { kind, amountUsd, turnId, view, createdAt, byAssistant: provider === "anthropic", estimated, running };
    });
}

export const sumUsd = (list: readonly Charge[]) => list.reduce((total, charge) => total + charge.amountUsd, 0);

export function spentOn(list: readonly Charge[]): Spent {
  const images = list.filter((charge) => !charge.byAssistant);
  const assistantUsd = sumUsd(list.filter((charge) => charge.byAssistant));
  const imagesUsd = sumUsd(images);
  return { assistantUsd, images: images.length, imagesUsd, totalUsd: assistantUsd + imagesUsd, estimatedUsd: sumUsd(list.filter((charge) => charge.estimated)) };
}

const asked = z.object({ text: z.string() }).catch({ text: "" });

/** The user's messages of a project by id, or the one with `turnId`: what each request asked, and when. */
export function askedMessages(projectId: string, turnId?: string): Map<string, { text: string; at: number }> {
  const { messages } = schema;
  const rows = db().select().from(messages)
    .where(and(eq(messages.projectId, projectId), eq(messages.role, "user"), turnId === undefined ? undefined : eq(messages.id, turnId))).all();
  return new Map(rows.map((row) => [row.id, { text: asked.parse(JSON.parse(row.data)).text, at: row.createdAt }]));
}

/** One request, from its own charges and the message that started it. */
export function requestSpending(turnId: string, list: readonly Charge[], message: { text: string; at: number } | undefined): RequestSpending {
  return { turnId, text: message?.text ?? "", at: message?.at ?? list[0]?.createdAt ?? 0, ...spentOn(list), running: list.some((charge) => charge.running) };
}

export const turnSpending = (projectId: string, turnId: string): RequestSpending =>
  requestSpending(turnId, charges(projectId, eq(schema.costLedger.turnId, turnId)), askedMessages(projectId, turnId).get(turnId));

/** The figures of the line under a reply. */
function replyCost(projectId: string, turnId: string): Spent {
  const { assistantUsd, images, imagesUsd, totalUsd, estimatedUsd } = turnSpending(projectId, turnId);
  return { assistantUsd, images, imagesUsd, totalUsd, estimatedUsd };
}

/** Add the message that closes a turn, with what the turn cost as the ledger has it. */
export const closeTurn = (projectId: string, turnId: string, data: Record<string, unknown> = {}): ChatMessage =>
  addMessage({ projectId, role: "system", kind: "result", data: { ...data, turnId, cost: replyCost(projectId, turnId) } });

/** After a further charge to a turn that is already closed: bring its closing message in line with the ledger. */
export function refreshClosedTurn(projectId: string, turnId: string) {
  const { messages } = schema;
  const closing = db().select({ id: messages.id }).from(messages)
    .where(and(eq(messages.projectId, projectId), eq(messages.kind, "result"), sql`json_extract(${messages.data}, '$.turnId') = ${turnId}`)).get();
  if (closing) updateMessage(closing.id, { cost: replyCost(projectId, turnId) });
}
