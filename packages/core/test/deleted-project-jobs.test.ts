// Issue #30, review: a project can be deleted while its jobs run or wait. The queue goes on without them:
//   - a running job is told to stop (its `signal` is aborted), and however it ends, nothing is left unhandled;
//   - what it still registers does not stay behind as an artifact of a project that is gone;
//   - a job that was waiting never starts;
//   - the jobs of other projects in the same lane run, queued before the deletion or after it.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "renderism-deleted-jobs-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("../src/index.ts");
type JobContext = Parameters<Parameters<typeof core.registerJobHandler>[1]>[1];
const unhandled: unknown[] = [];
const collect = (reason: unknown) => void unhandled.push(reason);
process.on("unhandledRejection", collect);
after(() => {
  process.off("unhandledRejection", collect);
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const project = (title: string) => core.createProject({ title }).id;

/** Wait until the job has ended, or two seconds: one that is stuck in the queue stays "queued". */
async function statusOf(jobId: string) {
  for (const deadline = Date.now() + 2000; Date.now() < deadline; ) {
    const job = core.getJob(jobId);
    if (job && job.finishedAt !== null) return job.status;
    await new Promise((done) => setTimeout(done, 5));
  }
  return core.getJob(jobId)?.status;
}

let lanes = 0;
/** A lane of its own with two job types: "held" runs until it is let go and then does `ending`; "plain" ends at once. */
function lane(ending: (projectId: string, ctx: JobContext) => unknown = () => null) {
  const name = `lane${++lanes}`;
  const ran: string[] = [];
  let started = () => {};
  let letGo = () => {};
  const running = new Promise<void>((done) => (started = done));
  const held = new Promise<void>((done) => (letGo = done));
  const seen: { signal?: AbortSignal } = {};
  core.registerJobHandler(`${name}.held`, async (job, ctx) => {
    seen.signal = ctx.signal;
    started();
    await held;
    return ending(job.projectId, ctx);
  });
  core.registerJobHandler(`${name}.plain`, async (job) => void ran.push(job.projectId));
  const queue = (projectId: string, type: "held" | "plain") => core.enqueueJob({ projectId, type: `${name}.${type}` }).id;
  return { queue, running, letGo, ran, seen };
}

for (const [how, ending] of [
  ["succeeds", () => "made"],
  ["fails", () => Promise.reject(new Error("stopped"))],
  ["reports its progress", (_id: string, ctx: JobContext) => ctx.progress(0.5, "Half way")],
  ["registers what it made", (id: string) => core.addArtifact({ projectId: id, kind: "render", relPath: "renders/late.png" })],
] as const) {
  test(`a project is deleted while its job runs, and the job then ${how}: nothing is left of it, and the jobs of other projects run`, async () => {
    unhandled.length = 0;
    const [gone, other] = [project("Gone"), project("Other")];
    const { queue, running, letGo } = lane(ending);
    queue(gone, "held");
    await running;
    const before = queue(other, "plain");
    const deletion = core.deleteProject(gone);
    letGo();
    await deletion;
    const later = queue(other, "plain");
    assert.deepEqual([await statusOf(before), await statusOf(later)], ["succeeded", "succeeded"], "the job queued before the deletion, and the one after");
    assert.deepEqual(unhandled, []);
    assert.deepEqual([core.listJobs(gone), core.listArtifacts(gone)], [[], []]);
  });
}

test("deleting a project tells its running job to stop, and no other project's", async () => {
  const [gone, other] = [project("Gone"), project("Other")];
  const [mine, theirs] = [lane(), lane()];
  mine.queue(gone, "held");
  const kept = theirs.queue(other, "held");
  await Promise.all([mine.running, theirs.running]);
  const deletion = core.deleteProject(gone);
  const aborted = [mine.seen.signal?.aborted, theirs.seen.signal?.aborted];
  mine.letGo();
  theirs.letGo();
  await deletion;
  assert.deepEqual(aborted, [true, false]);
  assert.equal(await statusOf(kept), "succeeded");
});

test("a project is deleted with one job running and one waiting: the waiting one never starts, and the next project's job runs", async () => {
  unhandled.length = 0;
  const [gone, other] = [project("Gone"), project("Other")];
  const { queue, running, letGo, ran } = lane();
  queue(gone, "held");
  queue(gone, "plain");
  await running;
  const deletion = core.deleteProject(gone);
  letGo();
  await deletion;
  assert.equal(await statusOf(queue(other, "plain")), "succeeded");
  assert.deepEqual(ran, [other]);
  assert.deepEqual(unhandled, []);
});

test("regression guard: a project is deleted while its job waits behind another project's: it never starts, and the others run", async () => {
  unhandled.length = 0;
  const [gone, other] = [project("Gone"), project("Other")];
  const { queue, running, letGo, ran } = lane();
  const first = queue(other, "held");
  queue(gone, "plain");
  await running;
  const deletion = core.deleteProject(gone);
  const last = queue(other, "plain");
  letGo();
  await deletion;
  assert.deepEqual([await statusOf(first), await statusOf(last)], ["succeeded", "succeeded"]);
  assert.deepEqual(ran, [other]);
  assert.deepEqual(unhandled, []);
});
