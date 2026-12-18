import { and, desc, eq, inArray } from "drizzle-orm";
import { db, onJobsRequeued, schema } from "./db/client.ts";
import { emitEvent } from "./events.ts";
import { FailureWithReason, GENERAL_REASON, reasonOf } from "./failures.ts";
import { newId, now } from "./ids.ts";
import { removeProjectDir } from "./paths.ts";
import type { Job, JobStatus } from "./types.ts";

export type JobContext = {
  /** Report progress from 0 to 1, with an optional short status line. */
  progress(value: number, message?: string): void;
  signal: AbortSignal;
  /**
   * Aborted when whoever asked for the job stopped (the user's Stop on the assistant's turn). Unlike
   * `signal` it does not break off what runs, which may be billed already: nothing new is started.
   */
  stop?: AbortSignal;
};
export type JobHandler = (job: Job, ctx: JobContext) => Promise<unknown>;

type State = {
  handlers: Map<string, JobHandler>;
  lanes: Map<string, Promise<void>>;
  waiters: Map<string, Array<(job: Job) => void>>;
  controllers: Map<string, AbortController>;
  /** Jobs queued again after a restart whose type has no handler yet: the ids by type, oldest first. */
  requeued: Map<string, string[]>;
};
// Handlers and running jobs live in this process, also across Next.js dev reloads.
const state: State = ((globalThis as any).__renderismJobs ??= {
  handlers: new Map(), lanes: new Map(), waiters: new Map(), controllers: new Map(), requeued: new Map(),
});

const TERMINAL: JobStatus[] = ["succeeded", "failed", "canceled"];
const fromRow = (row: typeof schema.jobs.$inferSelect): Job => ({
  ...row,
  status: row.status as JobStatus,
  payload: JSON.parse(row.payload),
  result: row.result === null ? null : JSON.parse(row.result),
});

export const getJob = (id: string): Job | undefined => {
  const row = db().select().from(schema.jobs).where(eq(schema.jobs.id, id)).get();
  return row && fromRow(row);
};

export const listJobs = (projectId: string, limit = 50): Job[] =>
  db().select().from(schema.jobs).where(eq(schema.jobs.projectId, projectId))
    .orderBy(desc(schema.jobs.createdAt)).limit(limit).all().map(fromRow);

/** Every job of one type in a project, newest first (the page picks the latest render of each view from them). */
export const listJobsOfType = (projectId: string, type: string): Job[] =>
  db().select().from(schema.jobs).where(and(eq(schema.jobs.projectId, projectId), eq(schema.jobs.type, type)))
    .orderBy(desc(schema.jobs.createdAt)).all().map(fromRow);

/** Change a job and tell the page. Undefined, and nothing done, when the job went with its deleted project. */
function patch(id: string, values: Partial<typeof schema.jobs.$inferInsert>): Job | undefined {
  db().update(schema.jobs).set(values).where(eq(schema.jobs.id, id)).run();
  const job = getJob(id);
  if (!job) return undefined;
  emitEvent(job.projectId, { type: "job.updated", job });
  if (TERMINAL.includes(job.status)) {
    for (const resolve of state.waiters.get(id) ?? []) resolve(job);
    state.waiters.delete(id);
    state.controllers.delete(id);
  }
  return job;
}

/** Handlers are registered once per process by the package that owns the job type. Jobs queued again after a restart start with it. */
export function registerJobHandler(type: string, handler: JobHandler) {
  state.handlers.set(type, handler);
  startRequeued(type);
}

onJobsRequeued((jobs) => {
  state.requeued.clear();
  for (const { id, type } of jobs) state.requeued.set(type, [...(state.requeued.get(type) ?? []), id]);
  for (const type of [...state.requeued.keys()]) startRequeued(type);
});

function startRequeued(type: string) {
  if (!state.handlers.has(type)) return;
  const ids = state.requeued.get(type) ?? [];
  state.requeued.delete(type);
  for (const id of ids) schedule(id, defaultLane(type));
}

/**
 * Queue a job. Jobs in the same lane run one at a time, in order; the default lane is the
 * part of the type before the first dot ("blender.preview" → "blender"). A job still waiting when
 * `stop` is aborted is canceled instead of started.
 */
export function enqueueJob(input: { projectId: string; type: string; payload?: unknown; lane?: string; stop?: AbortSignal }): Job {
  if (!state.handlers.has(input.type)) throw new Error(`no handler registered for job type "${input.type}"`);
  const id = newId();
  db().insert(schema.jobs).values({
    id, projectId: input.projectId, type: input.type, payload: JSON.stringify(input.payload ?? {}), createdAt: now(),
  }).run();
  const job = getJob(id)!;
  emitEvent(job.projectId, { type: "job.updated", job });

  schedule(id, input.lane ?? defaultLane(input.type), input.stop);
  return job;
}

const defaultLane = (type: string) => type.split(".")[0]!;

/** Run a queued job once the jobs before it in its lane are done. */
function schedule(id: string, lane: string, stop?: AbortSignal) {
  const controller = new AbortController();
  state.controllers.set(id, controller);
  const previous = state.lanes.get(lane) ?? Promise.resolve();
  state.lanes.set(lane, previous.then(() => execute(id, controller, stop)));
}

async function execute(id: string, controller: AbortController, stop?: AbortSignal) {
  const queued = getJob(id);
  if (!queued || queued.status !== "queued") return; // canceled while waiting
  if (stop?.aborted) {
    patch(id, { status: "canceled", finishedAt: now() });
    return;
  }
  const handler = state.handlers.get(queued.type)!;
  const job = patch(id, { status: "running", startedAt: now() });
  if (!job) return;
  let lastEmit = 0;
  try {
    const result = await handler(job, {
      signal: controller.signal,
      stop,
      progress(value, message) {
        const t = now();
        if (t - lastEmit < 150 && value < 1) return; // do not flood the database or the UI
        lastEmit = t;
        patch(id, { progress: Math.min(1, Math.max(0, value)), ...(message === undefined ? {} : { message }) });
      },
    });
    if (controller.signal.aborted) patch(id, { status: "canceled", finishedAt: now() });
    else patch(id, { status: "succeeded", progress: 1, result: JSON.stringify(result ?? null), finishedAt: now() });
  } catch (error) {
    if (controller.signal.aborted) patch(id, { status: "canceled", finishedAt: now() });
    else {
      patch(id, {
        status: "failed",
        error: error instanceof Error ? error.message : String(error),
        reason: reasonOf(error) ?? GENERAL_REASON,
        finishedAt: now(),
      });
    }
  }
  if (!getJob(id)) removeLateFiles(job.projectId);
}

/** A job's row goes only with its project: what the job wrote after the project was deleted goes too. */
function removeLateFiles(projectId: string) {
  try {
    removeProjectDir(projectId);
  } catch (error) {
    console.error(`The folder of the deleted project ${projectId} could not be removed:`, error); // the next job runs all the same
  }
}

/** Resolves when the job reaches a final state (it never rejects; check `status`). */
export function waitForJob(id: string): Promise<Job> {
  const job = getJob(id);
  if (!job) return Promise.reject(new Error(`job ${id} not found`));
  if (TERMINAL.includes(job.status)) return Promise.resolve(job);
  return new Promise((resolve) => {
    state.waiters.set(id, [...(state.waiters.get(id) ?? []), resolve]);
  });
}

/**
 * Queue a job and wait for it. Throws if it fails or is canceled; returns its result. A failure
 * throws the job's technical error, with its plain reason beside it.
 */
export async function runJob<T = unknown>(input: Parameters<typeof enqueueJob>[0]): Promise<{ job: Job; result: T }> {
  const job = await waitForJob(enqueueJob(input).id);
  if (job.status === "canceled") throw new Error("job was canceled");
  if (job.status !== "succeeded") throw new FailureWithReason(job.error ?? "job failed", job.reason ?? GENERAL_REASON);
  return { job, result: job.result as T };
}

export function cancelJob(id: string) {
  const job = getJob(id);
  if (!job || TERMINAL.includes(job.status)) return;
  state.controllers.get(id)?.abort();
  if (job.status === "queued") patch(id, { status: "canceled", finishedAt: now() });
}

/**
 * Cancel every job of a project that is about to be deleted. One that runs is told to stop, and counts
 * as canceled at once, so that whoever waits for it is answered while its row is still there.
 */
export function cancelProjectJobs(projectId: string) {
  const open = db().select({ id: schema.jobs.id }).from(schema.jobs)
    .where(and(eq(schema.jobs.projectId, projectId), inArray(schema.jobs.status, ["queued", "running"]))).all();
  for (const { id } of open) {
    state.controllers.get(id)?.abort();
    patch(id, { status: "canceled", finishedAt: now() });
  }
}
