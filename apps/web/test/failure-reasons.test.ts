// Issue #74 (W20 · Store a plain reason with each failure), the screen's side.
//
// A failed job now carries `reason` (Job.reason?: string | null), a sentence for the architect
// stored by the code that knew what went wrong; `error` keeps the technical text. What the screen
// shows for a failure:
//
//   runningIndicator(jobs, openedAt).failed[i].reason   (lib/phases.ts, the running indicator)
//   viewRenderState(view, artifacts, jobs).reason        (lib/render-states.ts, a view whose render failed)
//
// is the stored sentence when there is one. A job stored before this change has none; it gets the
// old fallback, failureReason(job.error), which stays for those jobs only.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Job, JobStatus } from "@renderism/core";

const dir = mkdtempSync(join(tmpdir(), "renderism-failure-reasons-web-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("@renderism/core");
const phases = import("../lib/phases.ts");
phases.catch(() => {});
const states = import("../lib/render-states.ts");
states.catch(() => {});
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const OPENED = 1_800_000_000_000;
let count = 0;
function job(status: JobStatus, fields: Partial<Job> = {}): Job {
  count += 1;
  return {
    id: `job-${count}`, projectId: "project-1", type: "render.view", status, progress: 0,
    message: "", payload: { source: "inputs/view-1.jpg", label: "Front" }, result: null, error: null,
    createdAt: OPENED + count, startedAt: OPENED + count, finishedAt: OPENED + 1_000 + count,
    ...fields,
  };
}

/** The message written for the assistant that #56 showed to the architect word for word: it looks like a sentence. */
const CROP_MESSAGE = 'The reference crop "facade render" is only 60x30 px, too small to carry a material or an object. Choose a larger box (at least 100 px on each side; the render is 600 px wide).';
const STORED = "One of the samples the assistant picked was too small to use. Ask the assistant to try again.";

test("the indicator shows the stored sentence of a failed job, not the technical error", async () => {
  const { runningIndicator } = await phases;
  const failed = job("failed", { error: CROP_MESSAGE, reason: STORED });
  const { failed: shown } = runningIndicator([failed], OPENED);
  assert.equal(shown.length, 1);
  assert.equal(shown[0]!.reason, STORED);
  assert.equal(shown[0]!.job.error, CROP_MESSAGE, "the job itself still has its technical error");
});

test("the indicator shows each failed job's own stored sentence", async () => {
  const { runningIndicator } = await phases;
  const first = job("failed", { error: "inputs/0a1b2c3d-front.jpg does not exist in this project", reason: "The view is no longer in the project. Add it again in Model." });
  const second = job("failed", { error: "Interrupted: the app was restarted.", reason: "The app was closed while this ran. Start it again." });
  const reasons = runningIndicator([first, second], OPENED).failed.map((entry): [string, string] => [entry.job.id, entry.reason]);
  assert.deepEqual(new Map(reasons), new Map<string, string | null | undefined>([[first.id, first.reason], [second.id, second.reason]]));
});

test("regression guard: a job stored before this change still gets a plain sentence from the old fallback", async () => {
  const { runningIndicator, failureReason } = await phases;
  const old = job("failed", { error: "Interrupted: the app was restarted.", reason: null });
  const { failed: shown } = runningIndicator([old], OPENED);
  assert.equal(shown[0]!.reason, failureReason(old.error));
  assert.notEqual(shown[0]!.reason, old.error, "the fallback turns the technical text into words");

  const older = job("failed", { error: "renders/0a1b2c3d.png is not a render of this project" });
  delete (older as Partial<Job>).reason;
  assert.equal(runningIndicator([older], OPENED).failed[0]!.reason, failureReason(older.error), "a job with no reason field at all gets the fallback too");
});

test("regression guard: an empty stored sentence is not shown; the fallback gives one instead", async () => {
  const { runningIndicator, failureReason } = await phases;
  const blank = job("failed", { error: "Interrupted: the app was restarted.", reason: "  " });
  assert.equal(runningIndicator([blank], OPENED).failed[0]!.reason, failureReason(blank.error));
});

test("a view whose latest render failed shows the stored sentence", async () => {
  const { viewRenderState } = await states;
  const view = { relPath: "inputs/view-1.jpg" };
  const failed = job("failed", { error: CROP_MESSAGE, reason: STORED });
  const state = viewRenderState(view, [], [failed]);
  assert.equal(state.key, "failed");
  assert.equal((state as { reason?: string }).reason, STORED);
});

test("regression guard: a view whose latest render failed before this change still gets the old fallback", async () => {
  const { viewRenderState } = await states;
  const { failureReason } = await phases;
  const view = { relPath: "inputs/view-1.jpg" };
  const failed = job("failed", { error: "Input buffer contains unsupported image format", reason: null });
  const state = viewRenderState(view, [], [failed]);
  assert.equal(state.key, "failed");
  assert.equal((state as { reason?: string }).reason, failureReason(failed.error));
});
