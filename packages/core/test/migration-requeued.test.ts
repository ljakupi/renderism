// Issue #155: the migration that lets a job remember it was queued again after a restart. As the add-migration
// skill asks: a fresh database, and one from before the change with jobs in it. How it is remembered is read only
// through what a restart does. The migration's own number is not named here: others may land before it.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, test } from "node:test";
import Database from "better-sqlite3";

const folders: string[] = [];
/** A new data folder; the app's database is opened in it on first use. */
function dataFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "renderism-migration-requeued-"));
  folders.push(folder);
  process.env.RENDERISM_DATA_DIR = folder;
  return folder;
}
dataFolder();
const core = await import("../src/index.ts");
afterEach(() => core.closeDb());
after(() => folders.forEach((folder) => rmSync(folder, { recursive: true, force: true })));

const BEFORE = 12; // the version of a database made by the code before this issue

/** What is in the file once the app has closed it: its version and the columns of its jobs. */
function inFile(folder: string) {
  core.closeDb();
  const raw = new Database(join(folder, "renderism.sqlite"), { readonly: true });
  try {
    return { version: raw.pragma("user_version", { simple: true }) as number, columns: raw.pragma("table_info(jobs)") };
  } finally {
    raw.close();
  }
}

/** A database from before this issue, with a project and its jobs. Version 12 is version 11 with one more column on projects. */
function before(): string {
  const folder = dataFolder();
  const old = new Database(join(folder, "renderism.sqlite"));
  old.exec(readFileSync(new URL("./fixtures/database-version-11.sql", import.meta.url), "utf8"));
  old.exec("ALTER TABLE projects ADD COLUMN shared_elements TEXT;");
  old.pragma(`user_version = ${BEFORE}`);
  old.prepare("INSERT INTO projects (id, title, created_at, updated_at) VALUES ('old-project-0001', 'Made before', 1000, 1000)").run();
  const job = old.prepare("INSERT INTO jobs (id, project_id, type, status, progress, message, payload, result, error, reason, created_at, started_at, finished_at) VALUES (?, 'old-project-0001', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  job.run("old-done", "render.view", "succeeded", 1, "Done", '{"source":"inputs/a.jpg"}', '{"relPath":"renders/a.png"}', null, null, 1000, 1100, 1200);
  job.run("old-failed", "render.view", "failed", 0.4, "", '{"source":"inputs/b.jpg"}', null, "no such file", "The view could not be read.", 2000, 2100, 2200);
  job.run("old-running", "render.view", "running", 0.5, "", '{"source":"inputs/c.jpg"}', null, null, null, 3000, 3100, null);
  job.run("old-physical", "physical.render", "running", 0.5, "", '{"viewId":"v1"}', null, null, null, 4000, 4100, null);
  old.close();
  return folder;
}

test("migration: a fresh database is past the version before this issue, and runs a job", async () => {
  const folder = dataFolder();
  const { id } = core.createProject({ title: "New" });
  core.registerJobHandler("test.fresh", async () => "ran");
  const job = await core.waitForJob(core.enqueueJob({ projectId: id, type: "test.fresh" }).id);
  assert.equal(job.status, "succeeded", job.error ?? "");
  const { version } = inFile(folder);
  assert.ok(version > BEFORE, `user_version is ${version}`);
});

test("migration: a database from before migrates, keeps its jobs whole, and its jobs table is that of a new database", () => {
  const folder = before();
  assert.partialDeepStrictEqual(core.getJob("old-done"), {
    id: "old-done", projectId: "old-project-0001", type: "render.view", status: "succeeded", progress: 1, message: "Done",
    payload: { source: "inputs/a.jpg" }, result: { relPath: "renders/a.png" }, error: null, reason: null, createdAt: 1000, startedAt: 1100, finishedAt: 1200,
  });
  assert.partialDeepStrictEqual(core.getJob("old-failed"), {
    status: "failed", payload: { source: "inputs/b.jpg" }, error: "no such file", reason: "The view could not be read.", createdAt: 2000, startedAt: 2100, finishedAt: 2200,
  });
  assert.partialDeepStrictEqual(core.getJob("old-running"), { status: "failed", reason: core.INTERRUPTED_REASON, payload: { source: "inputs/c.jpg" } });
  assert.deepEqual(core.listJobs("old-project-0001").map(({ id }) => id).sort(), ["old-done", "old-failed", "old-physical", "old-running"]);
  const migrated = inFile(folder);
  assert.ok(migrated.version > BEFORE, `user_version is ${migrated.version}`);

  const fresh = dataFolder();
  core.createProject({ title: "New" });
  assert.deepEqual(migrated, inFile(fresh), "the same version and the same table as in a new database");
});

test("migration: no job from before counts as queued again already: one left running is queued again, and fails at the restart after that", () => {
  before();
  assert.partialDeepStrictEqual(core.getJob("old-physical"), { status: "queued", payload: { viewId: "v1" } });
  core.closeDb();
  assert.partialDeepStrictEqual(core.getJob("old-physical"), { status: "failed", reason: core.INTERRUPTED_REASON });
});
