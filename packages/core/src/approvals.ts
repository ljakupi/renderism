import { desc, eq } from "drizzle-orm";
import { db, schema } from "./db/client.ts";
import { emitEvent } from "./events.ts";
import { newId, now } from "./ids.ts";
import type { Approval } from "./types.ts";

export type ApprovalDecision = "approved" | "rejected";
type Waiter = (approval: Approval) => void;
// Open requests are waited on in this process, also across Next.js dev reloads.
const waiters: Map<string, Waiter> = ((globalThis as any).__renderismApprovals ??= new Map());

export const getApproval = (id: string): Approval | undefined =>
  db().select().from(schema.approvals).where(eq(schema.approvals.id, id)).get();

export const listApprovals = (projectId: string): Approval[] =>
  db().select().from(schema.approvals).where(eq(schema.approvals.projectId, projectId))
    .orderBy(desc(schema.approvals.createdAt)).all();

export function createApproval(input: { projectId: string; title: string; detail?: string; kind?: string }): Approval {
  const approval: Approval = {
    id: newId(), projectId: input.projectId, kind: input.kind ?? "gate", title: input.title,
    detail: input.detail ?? "", status: "pending", note: "", createdAt: now(), resolvedAt: null,
  };
  db().insert(schema.approvals).values(approval).run();
  emitEvent(input.projectId, { type: "approval.updated", approval });
  return approval;
}

/** Resolves when the user answers. If `signal` aborts first, the request is closed as "canceled". */
export function waitForApproval(id: string, signal?: AbortSignal): Promise<Approval> {
  const existing = getApproval(id);
  if (!existing) return Promise.reject(new Error("approval not found"));
  if (existing.status !== "pending") return Promise.resolve(existing);
  return new Promise((resolve) => {
    waiters.set(id, resolve);
    signal?.addEventListener("abort", () => {
      if (waiters.has(id)) resolve(close(id, "canceled", "The run was stopped before this was answered."));
    }, { once: true });
  });
}

function close(id: string, status: string, note: string): Approval {
  db().update(schema.approvals).set({ status, note, resolvedAt: now() }).where(eq(schema.approvals.id, id)).run();
  const approval = getApproval(id)!;
  emitEvent(approval.projectId, { type: "approval.updated", approval });
  const waiter = waiters.get(id);
  waiters.delete(id);
  waiter?.(approval);
  return approval;
}

/** The user's answer. Only a pending request can be answered. */
export function resolveApproval(id: string, decision: ApprovalDecision, note = ""): Approval {
  const approval = getApproval(id);
  if (!approval) throw new Error("approval not found");
  if (approval.status !== "pending") throw new Error(`approval is already ${approval.status}`);
  return close(id, decision, note.slice(0, 2000));
}
