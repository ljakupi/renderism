// Issue #57: a view's size is stored when it is added. `packages/core` cannot read images, so
// `saveInput` takes the size the caller measured as an optional part of its argument
// (`size: { width, height }`), stores it in the two nullable columns `width` and `height` of the
// `inputs` table, and the `input.created` event that announces the view already carries it.
// A file that is not an image, or cannot be read as one, is saved without a size (null).
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { ProjectEvent } from "../src/index.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-view-size-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("../src/index.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
const SKP = new TextEncoder().encode("SketchUp Model, not an image");

/** Record the events of a project while `run` runs. */
function eventsDuring<T>(projectId: string, run: () => T): { result: T; events: ProjectEvent[] } {
  const events: ProjectEvent[] = [];
  const unsubscribe = core.subscribe(projectId, (event) => events.push(event));
  try {
    return { result: run(), events };
  } finally {
    unsubscribe();
  }
}

test("view size: saveInput stores the width and height it is given, and reading the project's views back returns them", () => {
  const projectId = core.createProject({ title: "Sized view" }).id;
  const saved = core.saveInput(projectId, { filename: "street-side.jpg", mime: "image/jpeg", bytes: JPEG, kind: "snapshot", size: { width: 1480, height: 740 } });
  assert.equal(saved.width, 1480);
  assert.equal(saved.height, 740);
  const [stored] = core.listInputs(projectId);
  assert.equal(stored?.id, saved.id);
  assert.equal(stored?.width, 1480);
  assert.equal(stored?.height, 740);
});

test("view size: the input.created event that announces the view already carries its width and height", () => {
  const projectId = core.createProject({ title: "Announced view" }).id;
  const { result: saved, events } = eventsDuring(projectId, () =>
    core.saveInput(projectId, { filename: "portrait.png", mime: "image/png", bytes: JPEG, kind: "snapshot", size: { width: 800, height: 1200 } }));
  const created = events.filter((event) => event.type === "input.created");
  assert.equal(created.length, 1, "one event announces the view");
  const announced = created[0]!.type === "input.created" ? created[0]!.input : undefined;
  assert.equal(announced?.id, saved.id);
  assert.equal(announced?.width, 800, "the event carries the width, so a tile never appears in one shape and changes to another");
  assert.equal(announced?.height, 1200);
});

test("view size: a file saved without a size (a model file) has none: width and height are null", () => {
  const projectId = core.createProject({ title: "Model file" }).id;
  const { result: saved, events } = eventsDuring(projectId, () =>
    core.saveInput(projectId, { filename: "modern-house.skp", mime: "", bytes: SKP, kind: "model_3d" }));
  assert.equal(saved.width, null);
  assert.equal(saved.height, null);
  const [stored] = core.listInputs(projectId);
  assert.equal(stored?.width, null);
  assert.equal(stored?.height, null);
  const announced = events.find((event) => event.type === "input.created");
  assert.ok(announced && announced.type === "input.created");
  assert.equal(announced.input.width, null);
  assert.equal(announced.input.height, null);
});

test("view size: the stored size survives closing and reopening the database", () => {
  const projectId = core.createProject({ title: "Reopened" }).id;
  core.saveInput(projectId, { filename: "panorama.jpg", mime: "image/jpeg", bytes: JPEG, kind: "snapshot", size: { width: 3000, height: 600 } });
  core.closeDb();
  const [stored] = core.listInputs(projectId);
  assert.equal(stored?.width, 3000);
  assert.equal(stored?.height, 600);
});
