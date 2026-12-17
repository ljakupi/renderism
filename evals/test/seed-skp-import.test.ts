// Issue #32: a project made with `node evals/seed.ts modern-house` has its SketchUp file imported into the
// 3D scene when the command ends, as one made in the app has. No Blender is started here (isolate() sees to
// it; the import itself is tested in packages/blender/test), so what shows is that the command ran the
// import to its end, and that a project is made all the same when it fails.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { evalsDir, isolate } from "./helpers.ts";

const dataDir = isolate("renderism-seed-import-");
const core = await import("@renderism/core");

test("seed: `node evals/seed.ts modern-house` runs the import of its SketchUp file to its end, and says why when it fails", () => {
  const { status, stdout, stderr } = spawnSync(process.execPath, ["seed.ts", "modern-house"], { cwd: evalsDir, env: { ...process.env, RENDERISM_DATA_DIR: dataDir }, encoding: "utf8" });
  assert.equal(status, 0, stderr);
  const id = /^project ([a-z0-9-]{8,64})$/m.exec(stdout)?.[1];
  assert.ok(id, stdout);
  const [job, ...more] = core.listJobsOfType(id, "blender.import");
  assert.ok(job, "the import is started");
  assert.equal(more.length, 0);
  assert.equal(job.status, "failed", "there is no Blender here");
  assert.ok(job.reason && stderr.includes(job.reason), `the command prints the reason; it printed: ${stderr}`);
  assert.equal(core.listArtifactsOfKind(id, "materials").length, 1);
});
