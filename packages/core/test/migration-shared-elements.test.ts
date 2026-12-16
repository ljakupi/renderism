// Issue #24, as amended: migration 12 stores the names of what the views share. As the add-migration skill asks: a fresh
// database reaches the new user_version, and one at the previous version (11) migrates with its projects intact.
// fixtures/database-version-11.sql is the schema of a database the code before this change made.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, test } from "node:test";
import Database from "better-sqlite3";

const folders: string[] = [];
/** A new data folder; the app's database is opened in it on first use. */
function dataFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "renderism-migration-shared-elements-"));
  folders.push(folder);
  process.env.RENDERISM_DATA_DIR = folder;
  return folder;
}
dataFolder();
const core = await import("../src/index.ts");
afterEach(() => core.closeDb());
after(() => folders.forEach((folder) => rmSync(folder, { recursive: true, force: true })));

/** What is in the file once the app has closed it: its version and the columns of its projects. */
function inFile(folder: string) {
  core.closeDb();
  const raw = new Database(join(folder, "renderism.sqlite"), { readonly: true });
  try {
    return {
      version: raw.pragma("user_version", { simple: true }) as number,
      columns: (raw.pragma("table_info(projects)") as { name: string; type: string; notnull: number; dflt_value: string | null }[])
        .map(({ name, type, notnull, dflt_value }) => ({ name, type, notnull, dflt_value })),
    };
  } finally {
    raw.close();
  }
}

const SIDES = { sides: [{ name: "street side", faces: 0 }], cameras: [{ view: "inputs/street.jpg", looks: 180, shows: ["street side"] }], north: null };
const SUN = { direction: 40, height: 35, light: "clear", why: "The canopy throws its shadow to the left.", lightBy: "user" };

/** A database at version 11 with two projects, one with everything a brief held then, and a view and a render of it. */
function versionEleven(): string {
  const folder = dataFolder();
  const old = new Database(join(folder, "renderism.sqlite"));
  old.exec(readFileSync(new URL("./fixtures/database-version-11.sql", import.meta.url), "utf8"));
  old.pragma("user_version = 11");
  old.prepare(`INSERT INTO projects (id, title, description, building_type, style_notes, stage, budget_usd, created_at, updated_at, start_mode, brief_scene, brief_look, brief_views, sides, sun)
    VALUES ('old-project-0001', 'Made before', 'A house', 'house', 'Warm', 'render', 12.5, 1000, 2000, 'existing', 'Pale render.', 'Evening.', 'SHARED ELEMENTS: deck.', ?, ?)`).run(JSON.stringify(SIDES), JSON.stringify(SUN));
  old.prepare("INSERT INTO projects (id, title, created_at, updated_at) VALUES ('old-project-0002', 'Empty', 1000, 1000)").run();
  old.prepare("INSERT INTO inputs (id, project_id, kind, filename, rel_path, created_at) VALUES ('old-input', 'old-project-0001', 'snapshot', 'street.jpg', 'inputs/street.jpg', 1000)").run();
  old.prepare("INSERT INTO views (id, project_id, input_id, rel_path, name, position, created_at) VALUES ('old-view', 'old-project-0001', 'old-input', 'inputs/street.jpg', 'Street', 0, 1000)").run();
  old.prepare(`INSERT INTO artifacts (id, project_id, kind, rel_path, meta, created_at) VALUES ('old-render', 'old-project-0001', 'render', 'renders/a.png', '{"source":"inputs/street.jpg","final":true}', 1000)`).run();
  old.close();
  return folder;
}

test("migration: a fresh database reaches user_version 12 or later, and a new project has no list of shared elements yet", () => {
  const folder = dataFolder();
  const { id } = core.createProject({ title: "New" });
  assert.equal(core.requireProject(id).sharedElements, null);
  const { version } = inFile(folder);
  assert.ok(version >= 12, `user_version is ${version}`);
});

test("migration: a database at user_version 11 migrates to 12 or later and keeps its projects whole, without a list of shared elements", () => {
  const folder = versionEleven();
  assert.partialDeepStrictEqual(core.requireProject("old-project-0001"), {
    id: "old-project-0001", title: "Made before", description: "A house", buildingType: "house", styleNotes: "Warm", stage: "render", budgetUsd: 12.5,
    createdAt: 1000, updatedAt: 2000, startMode: "existing", briefScene: "Pale render.", briefLook: "Evening.", briefViews: "SHARED ELEMENTS: deck.",
    sides: SIDES, sun: SUN, sharedElements: null,
  });
  assert.deepEqual(core.listProjects().map(({ id }) => id), ["old-project-0001", "old-project-0002"]);
  assert.deepEqual(core.listViews("old-project-0001").map(({ id, name }) => ({ id, name })), [{ id: "old-view", name: "Street" }]);
  assert.deepEqual(core.getArtifactByPath("old-project-0001", "renders/a.png")?.meta, { source: "inputs/street.jpg", final: true });
  const migrated = inFile(folder);
  assert.ok(migrated.version >= 12, `user_version is ${migrated.version}`);

  const fresh = dataFolder();
  core.createProject({ title: "New" });
  assert.deepEqual(migrated.columns, inFile(fresh).columns, "the same table as in a new database");
});

test("migration: a project from before takes a list of shared elements, which is there after a restart, and the others stay without", () => {
  versionEleven();
  core.setSharedElements("old-project-0001", ["Deck", "Outdoor lounge set"]);
  core.closeDb();
  assert.deepEqual(core.requireProject("old-project-0001").sharedElements, ["Deck", "Outdoor lounge set"]);
  assert.equal(core.requireProject("old-project-0001").briefViews, "SHARED ELEMENTS: deck.");
  assert.equal(core.requireProject("old-project-0002").sharedElements, null);
});
