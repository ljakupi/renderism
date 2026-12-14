// Issue #74 (W20 · Store a plain reason with each failure): the migration that stores a failed
// job's plain sentence next to its technical error, a nullable column `reason` on `jobs` (the seventh
// entry of MIGRATIONS in packages/core/src/db/client.ts). As the add-migration skill asks: a fresh
// database reaches the new user_version, and a database created at the previous version, with jobs
// in it, migrates and keeps them readable. Old failures have no sentence (the screen falls back to
// reading their technical error); a job the old app left running is failed with one on the next start.
//
// The old database is built here with the six migrations that existed before this issue, copied
// as they are (MIGRATIONS is not exported). Each test points the data folder at its own directory.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import Database from "better-sqlite3";

const dirs: string[] = [];
const newDataDir = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
};
process.env.RENDERISM_DATA_DIR = newDataDir("renderism-migration-job-reason-");
const core = await import("../src/index.ts");
after(() => {
  core.closeDb();
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

const OLD_MIGRATIONS = [
  `
  CREATE TABLE projects (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
    building_type TEXT NOT NULL DEFAULT '', style_notes TEXT NOT NULL DEFAULT '',
    stage TEXT NOT NULL DEFAULT 'upload', budget_usd REAL NOT NULL DEFAULT 25,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE TABLE inputs (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, kind TEXT NOT NULL, filename TEXT NOT NULL,
    rel_path TEXT NOT NULL, mime TEXT NOT NULL DEFAULT '', size_bytes INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL);
  CREATE TABLE jobs (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, type TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued',
    progress REAL NOT NULL DEFAULT 0, message TEXT NOT NULL DEFAULT '', payload TEXT NOT NULL DEFAULT '{}',
    result TEXT, error TEXT, created_at INTEGER NOT NULL, started_at INTEGER, finished_at INTEGER);
  CREATE TABLE artifacts (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, kind TEXT NOT NULL, rel_path TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT '', meta TEXT NOT NULL DEFAULT '{}', job_id TEXT, created_at INTEGER NOT NULL);
  CREATE TABLE approvals (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'gate', title TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', note TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL, resolved_at INTEGER);
  CREATE TABLE cost_ledger (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, provider TEXT NOT NULL, kind TEXT NOT NULL,
    amount_usd REAL NOT NULL, meta TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL);
  CREATE TABLE agent_sessions (
    project_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, updated_at INTEGER NOT NULL);
  CREATE TABLE messages (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, role TEXT NOT NULL, kind TEXT NOT NULL,
    data TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL);
  CREATE INDEX idx_inputs_project ON inputs(project_id);
  CREATE INDEX idx_jobs_project ON jobs(project_id, created_at);
  CREATE INDEX idx_artifacts_project ON artifacts(project_id, created_at);
  CREATE INDEX idx_approvals_project ON approvals(project_id, created_at);
  CREATE INDEX idx_cost_project ON cost_ledger(project_id);
  CREATE INDEX idx_messages_project ON messages(project_id, created_at);
  `,
  `
  ALTER TABLE projects ADD COLUMN start_mode TEXT;
  ALTER TABLE projects ADD COLUMN brief_scene TEXT NOT NULL DEFAULT '';
  ALTER TABLE projects ADD COLUMN brief_look TEXT NOT NULL DEFAULT '';
  `,
  `
  ALTER TABLE projects ADD COLUMN brief_views TEXT NOT NULL DEFAULT '';
  `,
  `
  ALTER TABLE inputs ADD COLUMN width INTEGER;
  ALTER TABLE inputs ADD COLUMN height INTEGER;
  `,
  `
  CREATE TABLE views (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, input_id TEXT, rel_path TEXT NOT NULL,
    name TEXT NOT NULL, view_group TEXT, position INTEGER NOT NULL, included INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL);
  CREATE INDEX idx_views_project ON views(project_id, position);
  CREATE UNIQUE INDEX idx_views_input ON views(input_id) WHERE input_id IS NOT NULL;
  `,
  `
  ALTER TABLE views ADD COLUMN review TEXT;
  ALTER TABLE views ADD COLUMN review_note TEXT NOT NULL DEFAULT '';
  `,
];

function userVersion(dir: string): number {
  core.closeDb();
  const raw = new Database(join(dir, "renderism.sqlite"), { readonly: true });
  try {
    return raw.pragma("user_version", { simple: true }) as number;
  } finally {
    raw.close();
  }
}

/** A database as it was before this issue: six migrations, user_version 6, a project with a failed, a succeeded and a running job. */
function oldDatabase(dir: string) {
  const old = new Database(join(dir, "renderism.sqlite"));
  for (const sql of OLD_MIGRATIONS) old.exec(sql);
  old.pragma("user_version = 6");
  const t = Date.UTC(2026, 11, 1);
  old.prepare("INSERT INTO projects (id, title, start_mode, created_at, updated_at) VALUES (?, ?, 'existing', ?, ?)").run("old-project-0074", "Made before #74", t, t);
  const job = old.prepare("INSERT INTO jobs (id, project_id, type, status, payload, result, error, created_at, started_at, finished_at) VALUES (?, 'old-project-0074', 'render.view', ?, ?, ?, ?, ?, ?, ?)");
  job.run("old-job-failed", "failed", JSON.stringify({ source: "inputs/oldfront-front.jpg" }), null, "inputs/oldfront-front.jpg does not exist in this project", t + 1000, t + 1000, t + 2000);
  job.run("old-job-done", "succeeded", JSON.stringify({ source: "inputs/oldfront-front.jpg" }), JSON.stringify({ relPath: "renders/oldrend1.png" }), null, t + 3000, t + 3000, t + 4000);
  job.run("old-job-running", "running", JSON.stringify({ source: "inputs/oldfront-front.jpg" }), null, null, t + 5000, t + 5000, null);
  old.close();
}

test("migration: a fresh database reaches user_version 7 or later, and a failure stores its sentence", async () => {
  const dir = newDataDir("renderism-migration-job-reason-fresh-");
  core.closeDb();
  process.env.RENDERISM_DATA_DIR = dir;
  const projectId = core.createProject({ title: "Fresh" }).id;
  core.registerJobHandler("test.migration-fails", async () => {
    throw Object.assign(new Error("technical text"), { reason: "The view could not be read. Add it again." });
  });
  const job = await core.waitForJob(core.enqueueJob({ projectId, type: "test.migration-fails" }).id);
  core.closeDb();
  const reloaded = core.getJob(job.id);
  assert.equal(reloaded?.reason, "The view could not be read. Add it again.", "the sentence survives a reload");
  assert.equal(reloaded?.error, "technical text");
  const version = userVersion(dir);
  assert.ok(version >= 7, `user_version is ${version}`);
});

test("migration: a database at user_version 6 migrates; its jobs stay readable, old failures have no sentence, and a job left running gets one", () => {
  const dir = newDataDir("renderism-migration-job-reason-old-");
  oldDatabase(dir);
  core.closeDb();
  process.env.RENDERISM_DATA_DIR = dir;

  const failed = core.getJob("old-job-failed");
  assert.equal(failed?.status, "failed");
  assert.equal(failed?.error, "inputs/oldfront-front.jpg does not exist in this project", "the technical error is kept");
  assert.equal(failed?.reason ?? null, null, "a failure stored before this change has no sentence");
  assert.deepEqual(failed?.payload, { source: "inputs/oldfront-front.jpg" });

  const done = core.getJob("old-job-done");
  assert.equal(done?.status, "succeeded");
  assert.deepEqual(done?.result, { relPath: "renders/oldrend1.png" });
  assert.equal(done?.reason ?? null, null);

  const interrupted = core.getJob("old-job-running");
  assert.equal(interrupted?.status, "failed");
  assert.match(interrupted?.error ?? "", /Interrupted: the app was restarted/);
  assert.equal(typeof interrupted?.reason, "string", "the job the old app left running is failed with a sentence");

  assert.deepEqual(core.listJobs("old-project-0074").map((job) => job.id).sort(), ["old-job-done", "old-job-failed", "old-job-running"]);
  const version = userVersion(dir);
  assert.ok(version >= 7, `user_version is ${version}`);
});
