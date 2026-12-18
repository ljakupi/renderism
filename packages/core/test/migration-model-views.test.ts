// Issue #151 (M2 · Model views): the migration that gives views a source and a revision, and adds the
// table view_revisions. As the add-migration skill asks: a fresh database reaches the new
// user_version with the new columns and table, and a database at the previous version (12) migrates
// with its image views whole: ids, order, group, included, review, note and marks, all on the image
// route after a restart. fixtures/database-version-12.sql is the schema the code before this issue made.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, test } from "node:test";
import Database from "better-sqlite3";

const folders: string[] = [];
/** A new data folder; the app's database is opened in it on first use. */
function dataFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "renderism-migration-model-views-"));
  folders.push(folder);
  process.env.RENDERISM_DATA_DIR = folder;
  return folder;
}
dataFolder();
const core = await import("../src/index.ts");
afterEach(() => core.closeDb());
after(() => folders.forEach((folder) => rmSync(folder, { recursive: true, force: true })));

type View = {
  id: string; name: string; relPath: string; inputId: string | null; group: string | null; position: number; included: boolean;
  review: string | null; reviewNote: string; source: unknown; revision: number;
};
const mv = core as unknown as { listViews(projectId: string): View[]; routeOf(view: View): "image" | "model" };

type Column = { name: string; type: string; notnull: number; dflt_value: string | null };
/** What is in the file once the app has closed it. */
function inFile(folder: string) {
  core.closeDb();
  const raw = new Database(join(folder, "renderism.sqlite"), { readonly: true });
  try {
    const columns = (table: string) => (raw.pragma(`table_info(${table})`) as Column[]).map(({ name, type, notnull, dflt_value }) => ({ name, type, notnull, dflt_value }));
    const uniqueIndexes = (table: string) => (raw.pragma(`index_list(${table})`) as { name: string; unique: number }[])
      .filter((index) => index.unique)
      .map((index) => (raw.pragma(`index_info(${index.name})`) as { name: string }[]).map((column) => column.name));
    return {
      version: raw.pragma("user_version", { simple: true }) as number,
      views: columns("views"),
      viewRevisions: columns("view_revisions"),
      viewRevisionsUnique: uniqueIndexes("view_revisions"),
    };
  } finally {
    raw.close();
  }
}

/**
 * A database at version 12 with one project and two image views: "Street" approved with a note and
 * two marks, "Above" left out and sorted as exterior, listed Above first.
 */
function versionTwelve(): string {
  const folder = dataFolder();
  const old = new Database(join(folder, "renderism.sqlite"));
  old.exec(readFileSync(new URL("./fixtures/database-version-12.sql", import.meta.url), "utf8"));
  old.pragma("user_version = 12");
  old.prepare("INSERT INTO projects (id, title, created_at, updated_at, start_mode) VALUES ('old-project-0001', 'Made before', 1000, 1000, 'existing')").run();
  const input = old.prepare("INSERT INTO inputs (id, project_id, kind, filename, rel_path, created_at) VALUES (?, 'old-project-0001', 'snapshot', ?, ?, ?)");
  input.run("old-input-street", "street.jpg", "inputs/street.jpg", 1000);
  input.run("old-input-above", "above.jpg", "inputs/above.jpg", 1001);
  const view = old.prepare(`INSERT INTO views (id, project_id, input_id, rel_path, name, view_group, position, included, created_at, review, review_note)
    VALUES (?, 'old-project-0001', ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  view.run("old-view-street", "old-input-street", "inputs/street.jpg", "Street", null, 1, 1, 1000, "approved", "Keep the warm evening light.");
  view.run("old-view-above", "old-input-above", "inputs/above.jpg", "Above", "exterior", 0, 0, 1001, null, "");
  const mark = old.prepare("INSERT INTO marks (id, project_id, view_id, position, shape, kind, points, note) VALUES (?, 'old-project-0001', 'old-view-street', ?, ?, ?, ?, ?)");
  mark.run("mark-a", 0, "point", "add", JSON.stringify([[0.2, 0.3]]), "A bench here");
  mark.run("mark-b", 1, "box", "remove", JSON.stringify([[0.5, 0.5], [0.7, 0.8]]), "");
  old.close();
  return folder;
}

const snapshot = (views: View[]) => views.map(({ id, name, relPath, inputId, group, included, review, reviewNote }) => ({ id, name, relPath, inputId, group, included, review, reviewNote }));
const EXPECTED = [
  { id: "old-view-above", name: "Above", relPath: "inputs/above.jpg", inputId: "old-input-above", group: "exterior", included: false, review: null, reviewNote: "" },
  { id: "old-view-street", name: "Street", relPath: "inputs/street.jpg", inputId: "old-input-street", group: null, included: true, review: "approved", reviewNote: "Keep the warm evening light." },
];

test("migration: a fresh database reaches user_version 13 or later, with views.source, views.revision and the table view_revisions", () => {
  const folder = dataFolder();
  core.createProject({ title: "New" });
  const fresh = inFile(folder);
  assert.ok(fresh.version >= 13, `user_version is ${fresh.version}`);
  const source = fresh.views.find((column) => column.name === "source");
  const revision = fresh.views.find((column) => column.name === "revision");
  assert.ok(source, "views has a column source");
  assert.equal(source.notnull, 0, "source is nullable: null is an image view");
  assert.ok(revision, "views has a column revision");
  assert.deepEqual([revision.notnull, revision.dflt_value], [1, "1"], "revision is NOT NULL DEFAULT 1");
  assert.deepEqual(
    ["id", "project_id", "view_id", "revision", "source", "geometry_key", "camera_key", "created_at"].filter((name) => !fresh.viewRevisions.some((column) => column.name === name)),
    [], `view_revisions has every column: ${fresh.viewRevisions.map((column) => column.name).join(", ")}`,
  );
  assert.ok(fresh.viewRevisionsUnique.some((columns) => columns.join(",") === "view_id,revision"), "view_revisions is unique on (view_id, revision)");
});

test("migrating a database with two image views keeps their ids, order, group, included, review, note and marks; both report route image after a restart", () => {
  const folder = versionTwelve();
  assert.deepEqual(snapshot(mv.listViews("old-project-0001")), EXPECTED);
  const migrated = inFile(folder);
  assert.ok(migrated.version >= 13, `user_version is ${migrated.version}`);

  // A restart: a new connection to the migrated file.
  core.closeDb();
  const views = mv.listViews("old-project-0001");
  assert.deepEqual(snapshot(views), EXPECTED, "ids, order, group, included, review and note are kept");
  for (const view of views) {
    assert.equal(mv.routeOf(view), "image", `${view.name} is an image view`);
    assert.equal(view.source, null, `${view.name} has no model source`);
    assert.equal(view.revision, 1, `${view.name} starts at revision 1`);
  }
  assert.deepEqual(
    core.listMarks("old-project-0001").map(({ id, viewId, shape, kind, points, note }) => ({ id, viewId, shape, kind, points, note })),
    [
      { id: "mark-a", viewId: "old-view-street", shape: "point", kind: "add", points: [[0.2, 0.3]], note: "A bench here" },
      { id: "mark-b", viewId: "old-view-street", shape: "box", kind: "remove", points: [[0.5, 0.5], [0.7, 0.8]], note: "" },
    ],
    "the two marks are kept on their view",
  );

  const fresh = dataFolder();
  core.createProject({ title: "New" });
  const made = inFile(fresh);
  assert.deepEqual(migrated.views, made.views, "views has the same columns as in a new database");
  assert.deepEqual(migrated.viewRevisions, made.viewRevisions, "view_revisions is the same as in a new database");
});
