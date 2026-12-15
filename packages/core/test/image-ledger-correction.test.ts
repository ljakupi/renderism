// Issue #46 (W8 · Real image prices): ledger rows written before this change hold a fixed guess
// ($0.03 or $0.11) beside the token counts of the call. They are corrected from those counts once,
// when the app first opens the database; the figure they held is kept in the row, as `earlierUsd`
// in its meta, and the row is no longer marked `estimated`. Every other row stays as it is.
//
// The old database is built here with the seven migrations that existed before this issue, copied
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
process.env.RENDERISM_DATA_DIR = newDataDir("renderism-ledger-correction-");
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

const PROJECT = "old-project-0046";
const MODEL = "gemini-nano-banana-3";
const usage = (input: number, thinking: number, image: number) => ({
  total_input_tokens: input, total_cached_tokens: 0, total_thought_tokens: thinking,
  total_output_tokens: image, output_tokens_by_modality: [{ modality: "image", tokens: image }],
});
const imageMeta = (size: string, used: unknown, model = MODEL) => JSON.stringify({ estimated: true, model, size, usage: used });

type OldRow = { id: string; provider: string; kind: string; usd: number; meta: string };
const WITH_USAGE: OldRow[] = [
  { id: "render-1", provider: "gemini", kind: "render", usd: 0.03, meta: imageMeta("1K", usage(6256, 1218, 1120)) },
  { id: "render-2", provider: "gemini", kind: "render", usd: 0.03, meta: imageMeta("1K", usage(10045, 1628, 1120)) },
  { id: "upscale-1", provider: "gemini", kind: "upscale", usd: 0.11, meta: imageMeta("4K", usage(1120, 0, 3780)) },
];
const WITHOUT_USAGE: OldRow[] = [
  { id: "no-usage", provider: "gemini", kind: "render", usd: 0.03, meta: imageMeta("1K", null) },
  { id: "empty-usage", provider: "gemini", kind: "upscale", usd: 0.11, meta: imageMeta("4K", {}) },
  { id: "unreadable-usage", provider: "gemini", kind: "render", usd: 0.03, meta: imageMeta("1K", { stub: true }) },
  { id: "zero-usage", provider: "gemini", kind: "render", usd: 0.03, meta: imageMeta("1K", usage(0, 0, 0)) },
  { id: "no-meta", provider: "gemini", kind: "render", usd: 0.03, meta: "{}" },
  { id: "agent-turn", provider: "anthropic", kind: "agent_turn", usd: 0.61, meta: JSON.stringify({ turns: 4, subtype: "success" }) },
];

/** The app's data folder as it was before this issue (user_version 7), with these ledger rows. */
function openOldDatabase(rows: OldRow[]) {
  const dir = newDataDir("renderism-ledger-correction-old-");
  const old = new Database(join(dir, "renderism.sqlite"));
  for (const sql of OLD_MIGRATIONS) old.exec(sql);
  old.pragma("user_version = 7");
  const t = Date.UTC(2026, 11, 13);
  old.prepare("INSERT INTO projects (id, title, start_mode, created_at, updated_at) VALUES (?, 'Made before #46', 'existing', ?, ?)").run(PROJECT, t, t);
  const insert = old.prepare("INSERT INTO cost_ledger (id, project_id, provider, kind, amount_usd, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)");
  for (const row of rows) insert.run(row.id, PROJECT, row.provider, row.kind, row.usd, row.meta, t);
  old.close();
  core.closeDb();
  process.env.RENDERISM_DATA_DIR = dir;
}
const ledger = () => core.db().select().from(core.schema.costLedger).all();
const row = (id: string) => {
  const found = ledger().find((entry) => entry.id === id);
  assert.ok(found, `the row ${id} is still there`);
  return { usd: found.amountUsd, meta: JSON.parse(found.meta) as Record<string, unknown> };
};
const near = (actual: number, expected: number, what: string) => assert.ok(Math.abs(actual - expected) < 1e-9, `${what}: ${actual}, not ${expected}`);

test("rows with stored usage are corrected from it, and the earlier figure is kept in the row", () => {
  openOldDatabase(WITH_USAGE);
  const expected: [string, number, number][] = [["render-1", 0.052119, 0.03], ["render-2", 0.0608775, 0.03], ["upscale-1", 0.11508, 0.11]];
  for (const [id, usd, earlier] of expected) {
    const { usd: now, meta } = row(id);
    near(now, usd, id);
    assert.equal(meta.earlierUsd, earlier, `${id} keeps its earlier figure`);
    assert.notEqual(meta.estimated, true, `${id} is no longer an estimate`);
    assert.deepEqual(meta.usage, JSON.parse(WITH_USAGE.find((old) => old.id === id)!.meta).usage, `${id} keeps its token counts`);
  }
  near(core.costSummary(PROJECT).spentUsd, 0.052119 + 0.0608775 + 0.11508, "the project's spending");
});

test("rows are corrected exactly once: opening the database again changes neither them nor rows written since", () => {
  openOldDatabase(WITH_USAGE);
  core.addCost(PROJECT, { provider: "gemini", kind: "render", amountUsd: 0.5, meta: { model: MODEL, size: "1K", usage: usage(6256, 1218, 1120) } });
  near(row("render-1").usd, 0.052119, "corrected on the first opening");
  const before = ledger();

  core.closeDb();
  assert.deepEqual(ledger(), before);
  core.closeDb();
  assert.deepEqual(ledger(), before);
});

test("regression guard: rows without readable usage, and the assistant's rows, are left alone", () => {
  openOldDatabase([...WITHOUT_USAGE, ...WITH_USAGE]);
  for (const old of WITHOUT_USAGE) assert.deepEqual(row(old.id), { usd: old.usd, meta: JSON.parse(old.meta) }, old.id);
});

test("a row of a model without a price, or with unreadable meta, is left alone and does not stop the others or the app", () => {
  openOldDatabase([
    { id: "other-model", provider: "gemini", kind: "render", usd: 0.03, meta: imageMeta("1K", usage(6256, 1218, 1120), "gemini-imaginary-9") },
    { id: "broken-meta", provider: "gemini", kind: "render", usd: 0.03, meta: "{not json" },
    WITH_USAGE[0]!,
  ]);
  const rows = ledger();
  assert.equal(rows.find((entry) => entry.id === "other-model")?.amountUsd, 0.03);
  assert.deepEqual(rows.filter((entry) => entry.id === "broken-meta").map((entry) => [entry.amountUsd, entry.meta]), [[0.03, "{not json"]]);
  near(row("render-1").usd, 0.052119, "the row that can be priced");
});
