// Issue #57: the migration that adds a view's size. Two nullable columns, `width` and `height`, on
// the `inputs` table (packages/core/src/db/client.ts, the fourth entry of MIGRATIONS). As the
// add-migration skill asks: a fresh database reaches the new user_version, and a database created at
// the previous version, with a row in the affected table, migrates and keeps that row readable.
//
// The old database is built here with the three migrations that existed before this issue, copied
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
process.env.RENDERISM_DATA_DIR = newDataDir("renderism-migration-");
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
];

/** What the database file says about itself, read with a connection of its own after the app's is closed. */
function inspect(dir: string) {
  core.closeDb();
  const raw = new Database(join(dir, "renderism.sqlite"), { readonly: true });
  try {
    const version = raw.pragma("user_version", { simple: true }) as number;
    const columns = raw.prepare("PRAGMA table_info(inputs)").all() as { name: string; type: string; notnull: number; dflt_value: unknown }[];
    return { version, columns: new Map(columns.map((column) => [column.name, column])) };
  } finally {
    raw.close();
  }
}

function assertSizeColumns(columns: Map<string, { type: string; notnull: number }>) {
  for (const name of ["width", "height"]) {
    const column = columns.get(name);
    assert.ok(column, `the inputs table has a "${name}" column`);
    assert.match(column.type, /^INTEGER$/i, `"${name}" holds whole pixels`);
    assert.equal(column.notnull, 0, `"${name}" is nullable, so rows saved before it stay valid`);
  }
}

test("migration: a fresh database reaches user_version 4 or later, with nullable width and height on inputs", () => {
  const dir = newDataDir("renderism-migration-fresh-");
  core.closeDb();
  process.env.RENDERISM_DATA_DIR = dir;
  const projectId = core.createProject({ title: "Fresh" }).id;
  core.saveInput(projectId, { filename: "street-side.jpg", mime: "image/jpeg", bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), kind: "snapshot" });
  const { version, columns } = inspect(dir);
  assert.ok(version >= 4, `user_version is ${version}`);
  assertSizeColumns(columns);
});

test("migration: a database at user_version 3, with a project and a view, migrates to 4 or later and keeps the view readable, without a size", () => {
  const dir = newDataDir("renderism-migration-old-");
  const old = new Database(join(dir, "renderism.sqlite"));
  for (const sql of OLD_MIGRATIONS) old.exec(sql);
  old.pragma("user_version = 3");
  const t = Date.UTC(2026, 10, 1);
  old.prepare("INSERT INTO projects (id, title, start_mode, created_at, updated_at) VALUES (?, ?, 'existing', ?, ?)").run("old-project-0001", "Made before #57", t, t);
  old.prepare("INSERT INTO inputs (id, project_id, kind, filename, rel_path, mime, size_bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run("old-view-0001", "old-project-0001", "snapshot", "street-side.jpg", "inputs/oldview1-street-side.jpg", "image/jpeg", 41810, t);
  old.close();

  core.closeDb();
  process.env.RENDERISM_DATA_DIR = dir;
  const [view, ...rest] = core.listInputs("old-project-0001");
  assert.equal(rest.length, 0);
  assert.equal(view?.id, "old-view-0001");
  assert.equal(view?.filename, "street-side.jpg");
  assert.equal(view?.relPath, "inputs/oldview1-street-side.jpg");
  assert.equal(view?.sizeBytes, 41810);
  assert.equal(view?.kind, "snapshot");
  assert.equal(view?.width, null);
  assert.equal(view?.height, null);
  assert.equal(core.getProject("old-project-0001")?.title, "Made before #57");

  const { version, columns } = inspect(dir);
  assert.ok(version >= 4, `user_version is ${version}`);
  assertSizeColumns(columns);
});
