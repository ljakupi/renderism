// Issue #113 (W23 · Spending overview): the migration that gives ledger rows the request (turn) they
// belong to and the view they are for: two nullable columns, turn_id and view, on cost_ledger. A fresh
// database reaches the new user_version, and one at the previous version (8) migrates with its rows
// unchanged. The seven SQL migrations are copied as they are; the eighth (issue #46) changes rows, not
// tables, so a database made by the seven and marked 8 is one at version 8.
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
process.env.RENDERISM_DATA_DIR = newDataDir("renderism-migration-spending-");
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
  `
  ALTER TABLE jobs ADD COLUMN reason TEXT;
  `,
];

const PROJECT = "old-project-0113";

function userVersion(dir: string): number {
  core.closeDb();
  const raw = new Database(join(dir, "renderism.sqlite"), { readonly: true });
  try {
    return raw.pragma("user_version", { simple: true }) as number;
  } finally {
    raw.close();
  }
}

test("migration: a fresh database reaches user_version 9 or later", () => {
  const dir = newDataDir("renderism-migration-spending-fresh-");
  core.closeDb();
  process.env.RENDERISM_DATA_DIR = dir;
  core.createProject({ title: "Fresh" });
  const version = userVersion(dir);
  assert.ok(version >= 9, `user_version is ${version}`);
});

test("migration: a database at user_version 8 keeps its ledger rows, which count in the overview as spending outside a request", () => {
  const dir = newDataDir("renderism-migration-spending-old-");
  const old = new Database(join(dir, "renderism.sqlite"));
  for (const sql of OLD_MIGRATIONS) old.exec(sql);
  old.pragma("user_version = 8");
  const t = Date.UTC(2026, 11, 14);
  old.prepare("INSERT INTO projects (id, title, start_mode, created_at, updated_at) VALUES (?, 'Made before #113', 'existing', ?, ?)").run(PROJECT, t, t);
  const insert = old.prepare("INSERT INTO cost_ledger (id, project_id, provider, kind, amount_usd, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)");
  insert.run("old-turn", PROJECT, "anthropic", "agent_turn", 0.61, JSON.stringify({ turns: 4, subtype: "success" }), t + 1);
  insert.run("old-render", PROJECT, "gemini", "render", 0.052119, "{}", t + 2);
  old.close();
  core.closeDb();
  process.env.RENDERISM_DATA_DIR = dir;

  const rows = core.db().select().from(core.schema.costLedger).all();
  assert.deepEqual(rows.map((row) => [row.id, row.amountUsd, row.createdAt]), [["old-turn", 0.61, t + 1], ["old-render", 0.052119, t + 2]]);
  const overview = core.spendingOverview(PROJECT);
  assert.ok(Math.abs(overview.spentUsd - 0.662119) < 1e-9, `the total is ${overview.spentUsd}`);
  assert.ok(Math.abs(overview.other.totalUsd - 0.662119) < 1e-9, `outside a request: ${overview.other.totalUsd}`);
  assert.deepEqual(overview.requests, []);
  const version = userVersion(dir);
  assert.ok(version >= 9, `user_version is ${version}`);
});
