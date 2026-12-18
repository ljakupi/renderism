// Issue #155 (M6 · The Mitsuba worker): a physical.render job is queued again after a restart only
// once. Left running a second time, it fails with the plain interrupted reason. Contract as in
// physical-restart.test.ts. In a file of its own: the job queued again is held running here and never
// let go, which would keep its lane busy for any other test in the same process.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import Database from "better-sqlite3";

const dir = mkdtempSync(join(tmpdir(), "renderism-physical-restart-twice-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("../src/index.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

let runs = 0;
core.registerJobHandler("physical.render", () => {
  runs++;
  return new Promise(() => {}); // still running when the app is restarted again
});

test("a physical.render job left running a second time is failed with the plain interrupted reason, and not queued again", async () => {
  const project = core.createProject({ title: "Twice" });
  const payload = { viewId: "view-3", purpose: "draft" };
  core.closeDb();
  const raw = new Database(join(dir, "renderism.sqlite"));
  raw.prepare("INSERT INTO jobs (id, project_id, type, status, payload, created_at, started_at) VALUES ('twice', ?, 'physical.render', 'running', ?, 1800000000000, 1800000000000)")
    .run(project.id, JSON.stringify(payload));
  raw.close();

  // First restart: queued again, and it starts.
  assert.notEqual(core.getJob("twice")?.status, "failed");
  const deadline = Date.now() + 10_000;
  while (core.getJob("twice")?.status !== "running" && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(core.getJob("twice")?.status, "running", "the job queued again was started");
  assert.equal(runs, 1);

  // Second restart while it runs.
  core.closeDb();
  const job = core.getJob("twice");
  assert.equal(job?.status, "failed");
  assert.equal(job?.reason, core.INTERRUPTED_REASON);
  assert.deepEqual(job?.payload, payload);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(runs, 1, "it is not run a third time");
  assert.equal(core.listJobsOfType(project.id, "physical.render").length, 1, "and no copy of it is queued");
});
