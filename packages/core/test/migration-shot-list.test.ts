// Issue #39 (W1 · Shot list): "Existing projects get a shot list from their uploads on first open
// (migration test)." The shot list is stored in a new `views` table (the next entry of MIGRATIONS in
// packages/core/src/db/client.ts). As the add-migration skill asks: a fresh database reaches the new
// user_version, and a database created at the previous version, with projects and uploads, migrates,
// keeps its rows readable, and each project's views of the design appear in its shot list the first
// time it is read (listViews), named after their files, in the order they were uploaded, included,
// and not yet sorted into exterior or interior. The contract of listViews is in shot-list.test.ts.
//
// The old database is built here with the four migrations that existed before this issue, copied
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
process.env.RENDERISM_DATA_DIR = newDataDir("renderism-migration-shot-list-");
const core = await import("../src/index.ts");
after(() => {
  core.closeDb();
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

type View = { id: string; projectId: string; inputId: string | null; relPath: string; name: string; group: string | null; position: number; included: boolean };
const shot = core as unknown as { listViews(projectId: string): View[] };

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
];

/** What the database file says about itself, read with a connection of its own after the app's is closed. */
function inspect(dir: string) {
  core.closeDb();
  const raw = new Database(join(dir, "renderism.sqlite"), { readonly: true });
  try {
    const version = raw.pragma("user_version", { simple: true }) as number;
    const tables = (raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((row) => row.name);
    return { version, tables };
  } finally {
    raw.close();
  }
}

/** A database as it was before this issue: four migrations, user_version 4, two projects with uploads. */
function oldDatabase(dir: string) {
  const old = new Database(join(dir, "renderism.sqlite"));
  for (const sql of OLD_MIGRATIONS) old.exec(sql);
  old.pragma("user_version = 4");
  const t = Date.UTC(2026, 10, 1);
  const project = old.prepare("INSERT INTO projects (id, title, start_mode, created_at, updated_at) VALUES (?, ?, 'existing', ?, ?)");
  project.run("old-project-0001", "Made before #39", t, t);
  project.run("old-project-0002", "Only a model file", t, t);
  const input = old.prepare("INSERT INTO inputs (id, project_id, kind, filename, rel_path, mime, size_bytes, width, height, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  // Inserted out of upload order, so the list must follow when each was added, not the row order.
  input.run("old-view-above", "old-project-0001", "snapshot", "from-above.jpg", "inputs/oldabove-from-above.jpg", "image/jpeg", 40210, 1480, 740, t + 3000);
  input.run("old-reference-1", "old-project-0001", "reference", "board-warm.jpg", "inputs/oldref01-board-warm.jpg", "image/jpeg", 20000, 800, 600, t + 2000);
  input.run("old-view-street", "old-project-0001", "snapshot", "street-side.jpg", "inputs/oldstrt1-street-side.jpg", "image/jpeg", 41810, 1480, 740, t + 1000);
  input.run("old-model-file1", "old-project-0001", "model_3d", "house.skp", "inputs/oldskp01-house.skp", "", 900000, null, null, t + 4000);
  input.run("old-model-file2", "old-project-0002", "model_3d", "modern-house.skp", "inputs/oldskp02-modern-house.skp", "", 900000, null, null, t);
  old.prepare("INSERT INTO artifacts (id, project_id, kind, rel_path, label, meta, created_at) VALUES (?, ?, 'render', ?, ?, ?, ?)")
    .run("old-render-0001", "old-project-0001", "renders/oldrend1.png", "street side", JSON.stringify({ source: "inputs/oldstrt1-street-side.jpg", final: true }), t + 5000);
  old.close();
}

test("migration: a fresh database reaches user_version 5 or later and has a views table", () => {
  const dir = newDataDir("renderism-migration-shot-list-fresh-");
  core.closeDb();
  process.env.RENDERISM_DATA_DIR = dir;
  const projectId = core.createProject({ title: "Fresh" }).id;
  core.saveInput(projectId, { filename: "street-side.jpg", mime: "image/jpeg", bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), kind: "snapshot" });
  assert.deepEqual(shot.listViews(projectId).map((view) => view.name), ["Street side"]);
  const { version, tables } = inspect(dir);
  assert.ok(version >= 5, `user_version is ${version}`);
  assert.ok(tables.includes("views"), `the database has a views table: ${tables.join(", ")}`);
});

test("migration: an existing project gets a shot list from its uploaded views on first open: named after the files, in upload order, included, not yet sorted", () => {
  const dir = newDataDir("renderism-migration-shot-list-old-");
  oldDatabase(dir);
  core.closeDb();
  process.env.RENDERISM_DATA_DIR = dir;

  const views = shot.listViews("old-project-0001");
  assert.deepEqual(views.map((view) => view.inputId), ["old-view-street", "old-view-above"], "the two views of the design, in the order they were uploaded; no reference, no model file");
  assert.deepEqual(views.map((view) => view.relPath), ["inputs/oldstrt1-street-side.jpg", "inputs/oldabove-from-above.jpg"], "each view is rendered from its upload, so its existing renders stay its own");
  assert.deepEqual(views.map((view) => view.name), ["Street side", "From above"]);
  for (const view of views) {
    assert.equal(view.projectId, "old-project-0001");
    assert.equal(view.included, true, `${view.name} is included`);
    assert.equal(view.group, null, `${view.name} is not sorted into exterior or interior by the migration`);
  }
  assert.deepEqual(shot.listViews("old-project-0002"), [], "a project with only a model file has no views");

  // The old rows are still readable.
  assert.equal(core.getProject("old-project-0001")?.title, "Made before #39");
  assert.deepEqual(core.listInputs("old-project-0001").map((input) => input.id).sort(), ["old-model-file1", "old-reference-1", "old-view-above", "old-view-street"]);
  assert.equal(core.getArtifactByPath("old-project-0001", "renders/oldrend1.png")?.meta.source, "inputs/oldstrt1-street-side.jpg");

  const { version, tables } = inspect(dir);
  assert.ok(version >= 5, `user_version is ${version}`);
  assert.ok(tables.includes("views"));
});

test("migration: opening an existing project again gives the same shot list, with the same ids and no second copy, and keeps what the user changed", () => {
  const dir = newDataDir("renderism-migration-shot-list-twice-");
  oldDatabase(dir);
  core.closeDb();
  process.env.RENDERISM_DATA_DIR = dir;

  const first = shot.listViews("old-project-0001");
  const edit = core as unknown as { updateView(id: string, patch: { name?: string }): View };
  edit.updateView(first[1]!.id, { name: "Bird's-eye" });
  core.closeDb();
  const second = shot.listViews("old-project-0001");
  assert.deepEqual(second.map((view) => view.id), first.map((view) => view.id), "the same views, once each");
  assert.deepEqual(second.map((view) => view.name), ["Street side", "Bird's-eye"], "a name the user gave is kept");
});
