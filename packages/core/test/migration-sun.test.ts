// Issue #115 (W25 · Sun control for uploaded images): the migration that stores the sun and the sides of
// the building. fixtures/database-version-10.sql is the schema of a database the code before this issue made.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import Database from "better-sqlite3";
import { sidesOf, storedIn, storedSun, sunOf, sunRead } from "./support/sun.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-migration-sun-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("../src/index.ts");
const api = sunOf(core);
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

test("migration: a project from before keeps its brief and has no sun, and takes one that survives a reload", () => {
  const old = new Database(join(dir, "renderism.sqlite"));
  old.exec(readFileSync(new URL("./fixtures/database-version-10.sql", import.meta.url), "utf8"));
  old.pragma("user_version = 10");
  const t = Date.UTC(2026, 11, 1);
  old.prepare("INSERT INTO projects (id, title, start_mode, brief_look, created_at, updated_at) VALUES ('old-project-0115', 'Made before', 'existing', 'Low evening sun.', ?, ?)").run(t, t);
  old.prepare("INSERT INTO inputs (id, project_id, kind, filename, rel_path, created_at) VALUES ('old-input', 'old-project-0115', 'snapshot', 'street.jpg', 'inputs/street.jpg', ?)").run(t);
  old.close();

  const before = storedIn(core, "old-project-0115");
  assert.deepEqual([before.title, before.briefLook, before.sun, before.sides], ["Made before", "Low evening sun.", null, null]);
  const { sides, cameras } = sidesOf("inputs/street.jpg", "", "");
  api.setSides("old-project-0115", { sides, cameras: cameras.slice(0, 1), north: null });
  api.setSun("old-project-0115", sunRead(90));
  core.closeDb();
  assert.deepEqual(storedIn(core, "old-project-0115").sun, storedSun(90));
  core.closeDb();
  const raw = new Database(join(dir, "renderism.sqlite"), { readonly: true });
  assert.ok((raw.pragma("user_version", { simple: true }) as number) >= 11);
  raw.close();
});
