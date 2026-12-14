// Issue #41 (W3 · Per-view review state): the migration that stores a view's review on the shot
// list's views (review-state.test.ts has the contract). As the add-migration skill asks: a fresh
// database reaches the new user_version, and a database created at the previous version, with a
// project, its views and a render, migrates, keeps its rows readable, and its views start with no
// decision; a decision made afterwards is stored and survives a reload.
//
// The old database is built here with the five migrations that existed before this issue, copied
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
process.env.RENDERISM_DATA_DIR = newDataDir("renderism-migration-review-state-");
const core = await import("../src/index.ts");
after(() => {
  core.closeDb();
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

type View = { id: string; name: string; relPath: string; review: string | null; reviewNote: string };
const reviewed = core as unknown as {
  listViews(projectId: string): View[];
  setViewReview?: (viewId: string, review: { review: "approved" } | { review: "needs-changes"; note: string }) => View;
};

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

/** A database as it was before this issue: five migrations, user_version 5, a project with two views, one of them rendered. */
function oldDatabase(dir: string) {
  const old = new Database(join(dir, "renderism.sqlite"));
  for (const sql of OLD_MIGRATIONS) old.exec(sql);
  old.pragma("user_version = 5");
  const t = Date.UTC(2026, 11, 1);
  old.prepare("INSERT INTO projects (id, title, start_mode, created_at, updated_at) VALUES (?, ?, 'existing', ?, ?)").run("old-project-0041", "Made before #41", t, t);
  const input = old.prepare("INSERT INTO inputs (id, project_id, kind, filename, rel_path, mime, size_bytes, width, height, created_at) VALUES (?, ?, 'snapshot', ?, ?, 'image/jpeg', 40000, 1480, 740, ?)");
  input.run("old-view-street", "old-project-0041", "street-side.jpg", "inputs/oldstrt1-street-side.jpg", t + 1000);
  input.run("old-view-above", "old-project-0041", "from-above.jpg", "inputs/oldabove-from-above.jpg", t + 2000);
  const view = old.prepare("INSERT INTO views (id, project_id, input_id, rel_path, name, view_group, position, included, created_at) VALUES (?, 'old-project-0041', ?, ?, ?, ?, ?, 1, ?)");
  view.run("old-shot-street", "old-view-street", "inputs/oldstrt1-street-side.jpg", "Main entrance", "exterior", 0, t + 1000);
  view.run("old-shot-above", "old-view-above", "inputs/oldabove-from-above.jpg", "From above", null, 1, t + 2000);
  old.prepare("INSERT INTO artifacts (id, project_id, kind, rel_path, label, meta, created_at) VALUES (?, 'old-project-0041', 'render', ?, ?, ?, ?)")
    .run("old-render-0041", "renders/oldrend1.png", "street side", JSON.stringify({ source: "inputs/oldstrt1-street-side.jpg", final: true }), t + 3000);
  old.close();
}

test("migration: a fresh database reaches user_version 6 or later, and its views start with no decision", () => {
  const dir = newDataDir("renderism-migration-review-state-fresh-");
  core.closeDb();
  process.env.RENDERISM_DATA_DIR = dir;
  const projectId = core.createProject({ title: "Fresh" }).id;
  core.saveInput(projectId, { filename: "street-side.jpg", mime: "image/jpeg", bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), kind: "snapshot" });
  assert.deepEqual(reviewed.listViews(projectId).map((view) => [view.name, view.review, view.reviewNote]), [["Street side", null, ""]]);
  const version = userVersion(dir);
  assert.ok(version >= 6, `user_version is ${version}`);
});

test("migration: an existing project's views keep their names and order and start with no decision; a decision made afterwards survives a reload", () => {
  const dir = newDataDir("renderism-migration-review-state-old-");
  oldDatabase(dir);
  core.closeDb();
  process.env.RENDERISM_DATA_DIR = dir;

  const views = reviewed.listViews("old-project-0041");
  assert.deepEqual(views.map((view) => [view.id, view.name, view.review, view.reviewNote]), [
    ["old-shot-street", "Main entrance", null, ""],
    ["old-shot-above", "From above", null, ""],
  ]);
  assert.equal(core.getArtifactByPath("old-project-0041", "renders/oldrend1.png")?.meta.source, "inputs/oldstrt1-street-side.jpg", "the old render is still readable");

  assert.equal(typeof reviewed.setViewReview, "function", "@renderism/core exports setViewReview");
  reviewed.setViewReview!("old-shot-street", { review: "approved" });
  core.closeDb();
  assert.deepEqual(reviewed.listViews("old-project-0041").map((view) => [view.id, view.review]), [["old-shot-street", "approved"], ["old-shot-above", null]]);

  const version = userVersion(dir);
  assert.ok(version >= 6, `user_version is ${version}`);
});
