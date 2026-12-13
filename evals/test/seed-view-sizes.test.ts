// Issue #57: every place that adds a view stores its size, `node evals/seed.ts` included. The seed
// script is run as the owner runs it, in a child process, with the data folder pointed at a
// temporary directory; the stored views are then read back through @renderism/core.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { evalsDir, isolate, tempDir } from "./helpers.ts";

const dataDir = isolate("renderism-seed-sizes-");
const core = await import("@renderism/core");

/** Run `node evals/seed.ts <fixture>` against the temporary data folder and return the project id it prints. */
function seed(fixture: string): string {
  const out = execFileSync(process.execPath, ["seed.ts", fixture], {
    cwd: evalsDir,
    env: { ...process.env, RENDERISM_DATA_DIR: dataDir, RENDERISM_EVALS_LOCAL: tempDir("renderism-seed-sizes-local-") },
    encoding: "utf8",
  });
  const id = /^project ([a-z0-9-]{8,64})$/m.exec(out)?.[1];
  assert.ok(id, `the seed script prints the project id:\n${out}`);
  return id;
}

test("seed: the views added by `node evals/seed.ts sample-building` each have their width and height stored, 1480 x 740", () => {
  const projectId = seed("sample-building");
  const views = core.listInputs(projectId).filter((input) => input.kind === "snapshot");
  assert.deepEqual(views.map((view) => view.filename).sort(), ["from-above.jpg", "street-side.jpg"]);
  for (const view of views) {
    assert.equal(view.width, 1480, `${view.filename} width`);
    assert.equal(view.height, 740, `${view.filename} height`);
  }
});

test("seed: the model file added by `node evals/seed.ts modern-house` has no size", () => {
  const projectId = seed("modern-house");
  const [model, ...rest] = core.listInputs(projectId);
  assert.equal(rest.length, 0, "the fixture adds one file");
  assert.equal(model?.filename, "modern-house-furnished.skp");
  assert.equal(model?.width, null);
  assert.equal(model?.height, null);
});
