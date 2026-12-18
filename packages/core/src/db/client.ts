import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { INTERRUPTED_REASON } from "../failures.ts";
import { dataDir } from "../paths.ts";
import { correctImageCosts } from "./correct-image-costs.ts";
import * as schema from "./schema.ts";

/**
 * Schema changes are appended here and applied in order; `PRAGMA user_version` records
 * how many have run. Never edit an entry that has shipped: add a new one. An entry is SQL, or a
 * function where the stored rows have to be worked out in code.
 */
const MIGRATIONS: (string | ((raw: Database.Database) => void))[] = [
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
  // The shot list. Existing projects get their rows from their uploads the first time the list is read (listViews).
  `
  CREATE TABLE views (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, input_id TEXT, rel_path TEXT NOT NULL,
    name TEXT NOT NULL, view_group TEXT, position INTEGER NOT NULL, included INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL);
  CREATE INDEX idx_views_project ON views(project_id, position);
  CREATE UNIQUE INDEX idx_views_input ON views(input_id) WHERE input_id IS NOT NULL;
  `,
  // The user's decision on a view's chosen render (issue #41): existing views start with none.
  `
  ALTER TABLE views ADD COLUMN review TEXT;
  ALTER TABLE views ADD COLUMN review_note TEXT NOT NULL DEFAULT '';
  `,
  // A failed job's reason in plain words, next to its technical error (issue #74): older failures have none.
  `
  ALTER TABLE jobs ADD COLUMN reason TEXT;
  `,
  // Image calls recorded at a guess get their cost from the token counts stored with them (issue #46).
  correctImageCosts,
  // What a charge was for (issue #113): the request (the user's message that started the turn) and the
  // view's image. Charges from before have neither.
  `
  ALTER TABLE cost_ledger ADD COLUMN turn_id TEXT;
  ALTER TABLE cost_ledger ADD COLUMN view TEXT;
  CREATE INDEX idx_cost_turn ON cost_ledger(turn_id);
  `,
  // What the user draws on a view, and the one list of requested changes made from it (issue #114).
  // A mark's id comes from the page, so it is unique within its project only.
  `
  CREATE TABLE marks (
    id TEXT NOT NULL, project_id TEXT NOT NULL, view_id TEXT NOT NULL, position INTEGER NOT NULL,
    shape TEXT NOT NULL, kind TEXT NOT NULL, points TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (project_id, id));
  CREATE INDEX idx_marks_view ON marks(view_id);
  CREATE TABLE requested_changes (
    project_id TEXT PRIMARY KEY, id TEXT NOT NULL, changes TEXT NOT NULL, confirmed INTEGER NOT NULL DEFAULT 0);
  `,
  // The sun of a project and the sides of its building, as JSON (issue #115). A project from before
  // has neither: its light stays the text of the brief.
  `
  ALTER TABLE projects ADD COLUMN sides TEXT;
  ALTER TABLE projects ADD COLUMN sun TEXT;
  `,
  // 12: the names of what the views share, as a list (issue #24)
  `ALTER TABLE projects ADD COLUMN shared_elements TEXT;`,
  // 13: views of the 3D model (issue #151). A view's source (JSON; null for a view of an uploaded image,
  // as every view before) and its revision; each change of a model view's source is one row of
  // view_revisions with the keys it was made with.
  `
  ALTER TABLE views ADD COLUMN source TEXT;
  ALTER TABLE views ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
  CREATE TABLE view_revisions (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, view_id TEXT NOT NULL, revision INTEGER NOT NULL,
    source TEXT NOT NULL, geometry_key TEXT NOT NULL, camera_key TEXT, created_at INTEGER NOT NULL);
  CREATE UNIQUE INDEX idx_view_revisions_view ON view_revisions(view_id, revision);
  `,
];

/** The connection; `$client` is the SQLite handle under it, for a query Drizzle cannot express. */
export type Db = BetterSQLite3Database<typeof schema> & { $client: Database.Database };
type Holder = { db?: Db; raw?: Database.Database; path?: string };
// One connection per process, also across Next.js dev reloads.
const holder: Holder = ((globalThis as any).__renderismDb ??= {});

function migrate(raw: Database.Database) {
  const current = raw.pragma("user_version", { simple: true }) as number;
  for (const [i, migration] of MIGRATIONS.entries()) {
    if (i < current) continue;
    raw.transaction(() => {
      if (typeof migration === "string") raw.exec(migration);
      else migration(raw);
      raw.pragma(`user_version = ${i + 1}`);
    })();
  }
}

/**
 * Job handlers, approval waiters and agent turns live in memory, so anything still open when the
 * process starts belongs to a previous run and can never finish. A turn's cost so far stays as it is.
 */
function recoverAfterRestart(raw: Database.Database) {
  const t = Date.now();
  raw.prepare(
    "UPDATE jobs SET status = 'failed', error = 'Interrupted: the app was restarted.', reason = ?, finished_at = ? WHERE status IN ('queued', 'running')",
  ).run(INTERRUPTED_REASON, t);
  raw.prepare(
    "UPDATE approvals SET status = 'expired', note = 'The app was restarted before this was answered.', resolved_at = ? WHERE status = 'pending'",
  ).run(t);
  raw.prepare(
    "UPDATE cost_ledger SET meta = json_set(json_remove(meta, '$.running'), '$.stopped', json('true')) WHERE kind = 'agent_turn' AND CASE WHEN json_valid(meta) THEN json_extract(meta, '$.running') END",
  ).run();
}

export function db(): Db {
  const path = resolve(dataDir(), "renderism.sqlite");
  if (holder.db && holder.path === path) return holder.db;
  mkdirSync(dataDir(), { recursive: true });
  const raw = new Database(path);
  raw.pragma("journal_mode = WAL");
  raw.pragma("foreign_keys = ON");
  migrate(raw);
  recoverAfterRestart(raw);
  holder.raw = raw;
  holder.path = path;
  holder.db = drizzle(raw, { schema });
  return holder.db;
}

export function closeDb() {
  holder.raw?.close();
  holder.db = undefined;
  holder.raw = undefined;
  holder.path = undefined;
}

export { schema };
