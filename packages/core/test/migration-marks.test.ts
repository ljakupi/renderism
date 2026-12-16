// Issue #114 (W24 · Draw on an uploaded view): the migration that stores the marks and the list of
// requested changes. A fresh database reaches the new user_version, and one at the previous version (9)
// keeps its rows and takes marks on its views. fixtures/database-version-9.sql is the schema of a
// database the code before this issue made.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import Database from "better-sqlite3";
import { mark, marksOf } from "./support/marks.ts";

const dirs: string[] = [];
const newDataDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "renderism-migration-marks-"));
  dirs.push(dir);
  return dir;
};
process.env.RENDERISM_DATA_DIR = newDataDir();
const core = await import("../src/index.ts");
const marks = marksOf(core);
after(() => {
  core.closeDb();
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function userVersion(dir: string): number {
  core.closeDb();
  const raw = new Database(join(dir, "renderism.sqlite"), { readonly: true });
  try {
    return raw.pragma("user_version", { simple: true }) as number;
  } finally {
    raw.close();
  }
}

test("migration: a fresh database reaches user_version 10 or later", () => {
  const dir = newDataDir();
  core.closeDb();
  process.env.RENDERISM_DATA_DIR = dir;
  core.createProject({ title: "Fresh" });
  const version = userVersion(dir);
  assert.ok(version >= 10, `user_version is ${version}`);
});

test("migration: a project from before keeps its views, has no marks and no list, and takes marks that survive a reload", () => {
  const dir = newDataDir();
  const old = new Database(join(dir, "renderism.sqlite"));
  old.exec(readFileSync(new URL("./fixtures/database-version-9.sql", import.meta.url), "utf8"));
  old.pragma("user_version = 9");
  const t = Date.UTC(2026, 11, 1);
  old.prepare("INSERT INTO projects (id, title, start_mode, created_at, updated_at) VALUES ('old-project-0114', 'Made before', 'existing', ?, ?)").run(t, t);
  old.prepare("INSERT INTO inputs (id, project_id, kind, filename, rel_path, created_at) VALUES ('old-input', 'old-project-0114', 'snapshot', 'street-side.jpg', 'inputs/old-street-side.jpg', ?)").run(t);
  old.prepare("INSERT INTO views (id, project_id, input_id, rel_path, name, position, review, created_at) VALUES ('old-view', 'old-project-0114', 'old-input', 'inputs/old-street-side.jpg', 'Main entrance', 0, 'approved', ?)").run(t);
  old.close();
  core.closeDb();
  process.env.RENDERISM_DATA_DIR = dir;

  assert.deepEqual(core.listViews("old-project-0114").map((view) => [view.id, view.name, view.review]), [["old-view", "Main entrance", "approved"]]);
  assert.deepEqual(marks.listMarks("old-project-0114"), []);
  assert.equal(marks.requestedChanges("old-project-0114"), null);
  marks.setViewMarks("old-view", [mark("lamp", "point", [[0.25, 0.75]])]);
  core.closeDb();
  assert.deepEqual(marks.listMarks("old-project-0114").map((each) => each.points), [[[0.25, 0.75]]]);
  assert.ok(userVersion(dir) >= 10);
});
