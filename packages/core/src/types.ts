import type { schema } from "./db/client.ts";
import type { Mark, RequestedChanges } from "./drawn-changes.ts";
import type { RequestHistory } from "./estimates.ts";
import type { BuildingSides, StoredSun } from "./sun.ts";
import type { View } from "./views.ts";

export type Project = Omit<typeof schema.projects.$inferSelect, "sharedElements" | "sun" | "sides"> & { sharedElements: string[] | null; sun: StoredSun | null; sides: BuildingSides | null };
export type InputFile = typeof schema.inputs.$inferSelect;
export type Approval = typeof schema.approvals.$inferSelect;

export type JobStatus = "queued" | "running" | "succeeded" | "failed" | "canceled";
export type Job = {
  id: string;
  projectId: string;
  type: string;
  status: JobStatus;
  progress: number;
  message: string;
  payload: unknown;
  result: unknown;
  error: string | null;
  /** A failed job's reason in plain words, for the architect. Jobs that failed before it was stored have none. */
  reason?: string | null;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
};

export type Artifact = {
  id: string;
  projectId: string;
  kind: string;
  relPath: string;
  label: string;
  meta: Record<string, unknown>;
  jobId: string | null;
  createdAt: number;
};

/** One item in a project's chat transcript. `data` depends on `kind`. */
export type ChatMessage = {
  id: string;
  projectId: string;
  role: "user" | "assistant" | "tool" | "system";
  kind: "text" | "tool" | "approval" | "result" | "error";
  data: Record<string, any>;
  createdAt: number;
};

export type CostSummary = { spentUsd: number; budgetUsd: number; remainingUsd: number };

/** Everything the UI is told about while a project is open (sent over SSE). */
export type ProjectEvent =
  | { type: "message.created"; message: ChatMessage }
  | { type: "message.updated"; message: ChatMessage }
  | { type: "assistant.delta"; messageId: string; text: string }
  | { type: "agent.status"; running: boolean; activity?: string }
  | { type: "job.updated"; job: Job }
  | { type: "artifact.created"; artifact: Artifact }
  | { type: "approval.updated"; approval: Approval }
  | { type: "input.created"; input: InputFile }
  | { type: "input.deleted"; inputId: string }
  | { type: "cost.updated"; cost: CostSummary }
  | { type: "estimates.updated"; requestHistory: RequestHistory }
  | { type: "project.updated"; project: Project }
  | { type: "views.updated"; views: View[] }
  /** `revision`: the number of the marks as they were stored then (`marksRevision`). */
  | { type: "marks.updated"; marks: Mark[]; requestedChanges: RequestedChanges | null; revision?: number };
