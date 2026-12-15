// Issue #74 (W20 · Store a plain reason with each failure), the job queue's side.
//
// The contract these tests use:
//
//   Job.reason?: string | null
//     Read back by getJob / listJobs / waitForJob. On a failed job: a sentence for the architect.
//     Job.error keeps the technical text, unchanged, for the assistant and for debugging.
//
//   A job handler gives the sentence by throwing an error with a string `reason` property next to
//   its technical `message` (an Error subclass or any Error with that property). The queue stores
//   `message` as the error and `reason` as the reason. An error without a reason, or a thrown value
//   that is not an Error, gets a general plain sentence from the queue.
//
//   runJob still throws an Error whose message is the technical error; that error also carries the
//   stored sentence as `reason`.
//
//   A job left queued or running when the app stopped is marked failed on the next start with the
//   technical error "Interrupted: the app was restarted." and a sentence of its own.
//
// How the reason is stored (a column, or a field inside the existing data) is the implementer's
// choice; these tests read it only through the package's functions.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import Database from "better-sqlite3";
import type { Job } from "../src/index.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-failure-reasons-core-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("../src/index.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

/** Signs that a text is written for a program, not for an architect. */
const PROGRAM_TEXT = /[<>_{}[\]`]|\b(?:inputs|renders|previews|panoramas|scene|passes)\/|\b[0-9a-f]{8}-|\b(?:payload|handler|job|null|undefined|ENOENT|EIO|SQLITE\w*|vips|zod)\b|Error:|\.ts\b/i;

function assertPlainReason(job: Job) {
  const reason = job.reason;
  assert.equal(typeof reason, "string", `a failed job stores a plain sentence next to its error; error was: ${job.error}`);
  const text = (reason as string).trim();
  assert.ok(text.length > 0 && text.length <= 300, `the sentence is short and not empty: ${JSON.stringify(reason)}`);
  assert.match(text, /^[A-Z]/, `the sentence starts as a sentence: ${JSON.stringify(reason)}`);
  assert.match(text, /[.!?]$/, `the sentence ends as a sentence: ${JSON.stringify(reason)}`);
  assert.doesNotMatch(text, PROGRAM_TEXT, `the sentence carries no file paths, ids or program words: ${JSON.stringify(reason)}`);
  assert.notEqual(text, job.error?.trim(), "the sentence is not the technical text shown word for word");
}

const TECHNICAL = "SQLITE_BUSY: database is locked at write (/app/packages/core/src/x.ts:12:3)";
core.registerJobHandler("test.anonymous", async () => {
  throw new Error(TECHNICAL);
});
core.registerJobHandler("test.thrown-text", async () => {
  // eslint-disable-next-line no-throw-literal
  throw "lane stalled";
});
const GIVEN = "The view could not be found. Add it again in Model, then try again.";
const GIVEN_TECHNICAL = "inputs/0a1b2c3d-front.png does not exist in this project";
core.registerJobHandler("test.with-reason", async () => {
  throw Object.assign(new Error(GIVEN_TECHNICAL), { reason: GIVEN });
});
core.registerJobHandler("test.ok", async () => ({ done: true }));

const run = async (projectId: string, type: string) => core.waitForJob(core.enqueueJob({ projectId, type }).id);

test("a failure that gives no sentence of its own stores a general plain sentence next to the technical error", async () => {
  const project = core.createProject({ title: "Anonymous failure" });
  const job = await run(project.id, "test.anonymous");
  assert.equal(job.status, "failed");
  assert.equal(job.error, TECHNICAL, "the technical error is stored unchanged");
  assertPlainReason(job);
  assert.deepEqual(core.getJob(job.id)?.reason, job.reason, "the sentence is stored, not only put on the event");
});

test("a thrown value that is not an Error still stores a plain sentence", async () => {
  const project = core.createProject({ title: "Thrown text" });
  const job = await run(project.id, "test.thrown-text");
  assert.equal(job.status, "failed");
  assert.equal(job.error, "lane stalled");
  assertPlainReason(job);
});

test("a failure that gives its own sentence stores that sentence, and its technical error unchanged", async () => {
  const project = core.createProject({ title: "Given sentence" });
  const job = await run(project.id, "test.with-reason");
  assert.equal(job.status, "failed");
  assert.equal(job.error, GIVEN_TECHNICAL);
  assert.equal(job.reason, GIVEN);
  const listed = core.listJobs(project.id).find((candidate) => candidate.id === job.id);
  assert.equal(listed?.reason, GIVEN, "the project's job list carries the sentence");
  assert.equal(listed?.error, GIVEN_TECHNICAL);
});

test("the job.updated event of a failure carries the sentence, so open pages see it", async () => {
  const project = core.createProject({ title: "Event" });
  const seen: Job[] = [];
  const stop = core.subscribe(project.id, (event: { type: string; job?: Job }) => {
    if (event.type === "job.updated" && event.job) seen.push(event.job);
  });
  try {
    await run(project.id, "test.with-reason");
  } finally {
    stop();
  }
  const failed = seen.find((job) => job.status === "failed");
  assert.equal(failed?.reason, GIVEN);
  assert.equal(failed?.error, GIVEN_TECHNICAL);
});

test("the technical error still reaches the caller: runJob throws it, with the sentence beside it", async () => {
  const project = core.createProject({ title: "runJob" });
  const error = await core.runJob({ projectId: project.id, type: "test.with-reason" })
    .then(() => undefined, (rejected: unknown) => rejected as Error & { reason?: unknown });
  assert.ok(error instanceof Error, "runJob was expected to throw");
  assert.equal(error.message, GIVEN_TECHNICAL, "the assistant's tools get the technical message");
  assert.equal(error.reason, GIVEN);
});

test("regression guard: a job that succeeds stores no failure sentence", async () => {
  const project = core.createProject({ title: "Succeeds" });
  const job = await run(project.id, "test.ok");
  assert.equal(job.status, "succeeded");
  assert.equal(job.reason ?? null, null);
  assert.equal(job.error, null);
});

test("failure path: a job interrupted by a restart of the app stores a plain sentence, and the technical text", async () => {
  const project = core.createProject({ title: "Restarted" });
  core.closeDb();
  // The previous run of the app left one job running and one waiting.
  const raw = new Database(join(dir, "renderism.sqlite"));
  const insert = raw.prepare("INSERT INTO jobs (id, project_id, type, status, payload, created_at, started_at) VALUES (?, ?, 'render.view', ?, '{}', ?, ?)");
  insert.run("restart-running", project.id, "running", 1_800_000_000_000, 1_800_000_000_000);
  insert.run("restart-queued", project.id, "queued", 1_800_000_000_001, null);
  raw.close();

  for (const id of ["restart-running", "restart-queued"]) {
    const job = core.getJob(id);
    assert.equal(job?.status, "failed");
    assert.match(job!.error ?? "", /Interrupted: the app was restarted/, "the technical text is kept");
    assertPlainReason(job!);
  }
  const general = (await run(project.id, "test.anonymous")).reason;
  assert.notEqual(core.getJob("restart-running")?.reason, general, "a restart says what happened instead of the general sentence");
});

test("regression guard: a failed job stored before this change still reads back with its technical error", async () => {
  const project = core.createProject({ title: "Stored before" });
  core.closeDb();
  const raw = new Database(join(dir, "renderism.sqlite"));
  raw.prepare("INSERT INTO jobs (id, project_id, type, status, payload, error, created_at, finished_at) VALUES ('old-failure', ?, 'render.view', 'failed', '{}', ?, 1, 2)")
    .run(project.id, "inputs/0a1b2c3d-front.png does not exist in this project");
  raw.close();

  const job = core.getJob("old-failure");
  assert.equal(job?.status, "failed");
  assert.equal(job?.error, "inputs/0a1b2c3d-front.png does not exist in this project");
  assert.ok(job?.reason === null || job?.reason === undefined || typeof job?.reason === "string");
});

// A handler that runs until it is stopped, then throws as an aborted call does.
core.registerJobHandler("test.until-stopped", async (_job, ctx) => {
  await new Promise<void>((resolve) => ctx.signal.addEventListener("abort", () => resolve(), { once: true }));
  throw Object.assign(new Error("This operation was aborted"), { reason: "A sentence that must not be stored for a stop." });
});

test("a job that is stopped while it runs is canceled and stores no failure sentence", async () => {
  const project = core.createProject({ title: "Stopped while running" });
  const queued = core.enqueueJob({ projectId: project.id, type: "test.until-stopped", lane: "stop-running" });
  while (core.getJob(queued.id)?.status !== "running") await new Promise((resolve) => setImmediate(resolve));
  core.cancelJob(queued.id);
  const job = await core.waitForJob(queued.id);
  assert.equal(job.status, "canceled");
  assert.equal(job.reason ?? null, null, "a stop is not a failure, so it has no reason");
  assert.equal(job.error, null);
  assert.equal(core.getJob(job.id)?.reason ?? null, null);
});

test("a job that is stopped while it waits is canceled and stores no failure sentence", async () => {
  const project = core.createProject({ title: "Stopped while waiting" });
  // The first job holds the lane, so the second waits its turn.
  const first = core.enqueueJob({ projectId: project.id, type: "test.until-stopped", lane: "stop-waiting" });
  const second = core.enqueueJob({ projectId: project.id, type: "test.until-stopped", lane: "stop-waiting" });
  core.cancelJob(second.id);
  core.cancelJob(first.id);
  for (const id of [first.id, second.id]) {
    const job = await core.waitForJob(id);
    assert.equal(job.status, "canceled");
    assert.equal(job.reason ?? null, null);
  }
});
