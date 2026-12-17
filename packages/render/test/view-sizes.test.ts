// Issue #57: a view's size, in pixels, as the image is displayed (after the photo's rotation).
//
// The contract these tests rely on (packages/render public surface):
// - `measureImage(bytes: Uint8Array): Promise<{ width: number; height: number } | null>` measures
//   an uploaded file from its bytes, following the rule of `imageSize` for rotated photos
//   (orientation tags 5 to 8 swap width and height). It reads the image's header, not its pixels.
//   A file that is not an image, or cannot be read as one, gives null.
// - `measureViewSizes(projectId: string): Promise<unknown>` measures the image views of a project
//   that have no size yet and stores the size (through a setter in packages/core). The project's
//   state route calls it before answering. It measures nothing when every view has a size, and a
//   file it cannot read is left without one and not tried again.
//
// "A database made before this issue" is built here as it was: the three migrations that existed
// before this issue, applied with node:sqlite, and user_version 3. Only then is @renderism/core loaded.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const dir = mkdtempSync(join(tmpdir(), "renderism-view-sizes-"));
process.env.RENDERISM_DATA_DIR = dir;

// The schema as it stood before this issue (packages/core/src/db/client.ts, migrations 1 to 3).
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

const OLD_PROJECT = "old-project-0001";
/** The rows of the old project: two image views, a model file and a file with an image name that is not an image. */
const OLD_ROWS = [
  { id: "old-view-street", kind: "snapshot", filename: "street-side.jpg", relPath: "inputs/oldview1-street-side.jpg" },
  { id: "old-view-rotated", kind: "snapshot", filename: "phone-photo.jpg", relPath: "inputs/oldview2-phone-photo.jpg" },
  { id: "old-model-file", kind: "model_3d", filename: "modern-house.skp", relPath: "inputs/oldview3-modern-house.skp" },
  { id: "old-view-broken", kind: "snapshot", filename: "broken.jpg", relPath: "inputs/oldview4-broken.jpg" },
] as const;
{
  const old = new DatabaseSync(join(dir, "renderism.sqlite"));
  for (const sql of OLD_MIGRATIONS) old.exec(sql);
  old.exec("PRAGMA user_version = 3");
  const t = Date.UTC(2026, 10, 1);
  old.prepare("INSERT INTO projects (id, title, start_mode, created_at, updated_at) VALUES (?, ?, 'existing', ?, ?)").run(OLD_PROJECT, "Made before #57", t, t);
  const insert = old.prepare("INSERT INTO inputs (id, project_id, kind, filename, rel_path, mime, size_bytes, created_at) VALUES (?, ?, ?, ?, ?, '', 0, ?)");
  OLD_ROWS.forEach((row, index) => insert.run(row.id, OLD_PROJECT, row.kind, row.filename, row.relPath, t + index));
  old.close();
}

const core = await import("@renderism/core");
const render = await import("../src/index.ts");
const images = await import("@renderism/images");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

/** The sample building's street-side view (evals/fixtures/sample-building), 1480 x 740. */
const STREET_SIDE = fileURLToPath(new URL("../../../evals/fixtures/sample-building/views/street-side.jpg", import.meta.url));
const SKP = fileURLToPath(new URL("../../../evals/fixtures/modern-house/modern-house-furnished.skp", import.meta.url));

const solid = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: "#8a7f72" } });
/** A JPEG of `width` x `height` stored pixels with the given orientation tag (1 = upright). */
const jpegWithOrientation = async (width: number, height: number, orientation: number) =>
  new Uint8Array(await solid(width, height).jpeg().withMetadata({ orientation }).toBuffer());

/**
 * A JPEG whose header says `width` x `height` px but which holds the pixels of a 300 x 200 image:
 * measuring it from its header gives the header's size; decoding it fails.
 */
async function headerOnlyJpeg(width: number, height: number): Promise<Uint8Array> {
  const bytes = Buffer.from(await solid(300, 200).jpeg().toBuffer());
  for (let at = 2; at < bytes.length; ) {
    assert.equal(bytes[at], 0xff, "a JPEG marker");
    const marker = bytes[at + 1]!;
    if (marker >= 0xc0 && marker <= 0xc2) {
      bytes.writeUInt16BE(height, at + 5);
      bytes.writeUInt16BE(width, at + 7);
      return new Uint8Array(bytes);
    }
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  throw new Error("no frame header found in the generated JPEG");
}

const sizeOf = (projectId: string, inputId: string) => {
  const input = core.listInputs(projectId).find((i) => i.id === inputId);
  assert.ok(input, `the input ${inputId} is listed`);
  return { width: input.width, height: input.height };
};

// ---------------------------------------------------------------------------------------------
// measureImage: the size of an uploaded file, from its bytes
// ---------------------------------------------------------------------------------------------

test("measure: the sample building's street-side view measures 1480 x 740", async () => {
  assert.deepEqual(await images.measureImage(new Uint8Array(readFileSync(STREET_SIDE))), { width: 1480, height: 740 });
});

test("measure: a PNG measures its own width and height", async () => {
  const png = new Uint8Array(await solid(320, 210).png().toBuffer());
  assert.deepEqual(await images.measureImage(png), { width: 320, height: 210 });
});

test("measure: a photo stored rotated (orientation 6 or 8) has the size it is displayed at, width and height swapped", async () => {
  for (const orientation of [6, 8]) {
    assert.deepEqual(await images.measureImage(await jpegWithOrientation(300, 200, orientation)), { width: 200, height: 300 }, `orientation ${orientation}`);
  }
});

test("measure: a photo upright or upside down (orientation 1 or 3) keeps its stored width and height", async () => {
  for (const orientation of [1, 3]) {
    assert.deepEqual(await images.measureImage(await jpegWithOrientation(300, 200, orientation)), { width: 300, height: 200 }, `orientation ${orientation}`);
  }
});

test("measure: a file that is not an image, an empty file and a SketchUp file have no size (null)", async () => {
  assert.equal(await images.measureImage(new TextEncoder().encode("this is not an image")), null);
  assert.equal(await images.measureImage(new Uint8Array(0)), null);
  assert.equal(await images.measureImage(new Uint8Array(readFileSync(SKP))), null);
});

test("measure: reads the image's header, not its pixels: a JPEG whose header says 16000 x 12000 px, with the pixels missing, measures 16000 x 12000", async () => {
  assert.deepEqual(await images.measureImage(await headerOnlyJpeg(16000, 12000)), { width: 16000, height: 12000 });
});

// ---------------------------------------------------------------------------------------------
// A database made before this issue, and views saved without a size
// ---------------------------------------------------------------------------------------------

test("old database: a database made before this issue opens without error; a view in it gets its size the first time its project is measured, a model file and an unreadable image get none, and a second time measures nothing", async () => {
  assert.equal(core.getProject(OLD_PROJECT)?.title, "Made before #57");
  const before = core.listInputs(OLD_PROJECT);
  assert.deepEqual(before.map((input) => input.id), OLD_ROWS.map((row) => row.id));
  for (const input of before) {
    assert.equal(input.width, null, `${input.filename} has no width before it is measured`);
    assert.equal(input.height, null, `${input.filename} has no height before it is measured`);
  }

  core.ensureProjectDirs(OLD_PROJECT);
  const file = (id: string) => core.resolveInProject(OLD_PROJECT, OLD_ROWS.find((row) => row.id === id)!.relPath);
  writeFileSync(file("old-view-street"), readFileSync(STREET_SIDE));
  writeFileSync(file("old-view-rotated"), await jpegWithOrientation(300, 200, 6));
  writeFileSync(file("old-model-file"), new TextEncoder().encode("SketchUp Model, not an image"));
  writeFileSync(file("old-view-broken"), new TextEncoder().encode("this is not an image"));

  await render.measureViewSizes(OLD_PROJECT);
  assert.deepEqual(sizeOf(OLD_PROJECT, "old-view-street"), { width: 1480, height: 740 });
  assert.deepEqual(sizeOf(OLD_PROJECT, "old-view-rotated"), { width: 200, height: 300 }, "a photo stored rotated has the size it is displayed at");
  assert.deepEqual(sizeOf(OLD_PROJECT, "old-model-file"), { width: null, height: null }, "a model file has no size");
  assert.deepEqual(sizeOf(OLD_PROJECT, "old-view-broken"), { width: null, height: null }, "an unreadable image has no size");

  // Files never change under their path in the app; changing them here shows whether the second
  // read measures anything. A view that has a size is not measured again, and the file that could
  // not be read is not tried again.
  writeFileSync(file("old-view-street"), await solid(300, 200).jpeg().toBuffer());
  writeFileSync(file("old-view-broken"), await solid(300, 200).jpeg().toBuffer());
  await render.measureViewSizes(OLD_PROJECT);
  assert.deepEqual(sizeOf(OLD_PROJECT, "old-view-street"), { width: 1480, height: 740 }, "the second read measured the view again");
  assert.deepEqual(sizeOf(OLD_PROJECT, "old-view-broken"), { width: null, height: null }, "the second read tried the unreadable file again");
});

test("measuring a project whose views all have a size changes nothing", async () => {
  const projectId = core.createProject({ title: "Every view sized" }).id;
  const view = core.saveInput(projectId, {
    filename: "street-side.jpg", mime: "image/jpeg", bytes: readFileSync(STREET_SIDE), kind: "snapshot", size: { width: 1480, height: 740 },
  });
  writeFileSync(core.resolveInProject(projectId, view.relPath), await solid(300, 200).jpeg().toBuffer());
  await render.measureViewSizes(projectId);
  assert.deepEqual(sizeOf(projectId, view.id), { width: 1480, height: 740 });
});

test("measuring a project with no views does nothing and does not fail", async () => {
  const projectId = core.createProject({ title: "Nothing added" }).id;
  await render.measureViewSizes(projectId);
  assert.deepEqual(core.listInputs(projectId), []);
});
