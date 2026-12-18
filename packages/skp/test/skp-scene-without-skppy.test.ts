// Issue #152: the fixture imported where skppy cannot run (RENDERISM_SKPPY_PYTHON names a file that is not
// there). The import goes on without the sun and site settings, and says what it could not read. The
// contract is at the top of skp-scene.test.ts; beside it, the import then has the info finding "sun-not-read".
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { FIXTURE } from "./support/skp-files.ts";
import { readFolder, temporaryData } from "./support/skp-scene.ts";

const { dir, remove } = temporaryData("skp-scene-without-skppy");
process.env.RENDERISM_SKPPY_PYTHON = join(dir, "no-python");
const core = await import("@renderism/core");
after(() => {
  core.closeDb();
  remove();
});

test("with RENDERISM_SKPPY_PYTHON pointing at a missing file, the fixture still publishes, with capabilities.sun = \"unsupported-by-reader\"", async () => {
  const skp = await import("../src/index.ts");
  const scene = await import("../../scene/src/index.ts");
  skp.registerSkpJobs();
  scene.registerSceneJobs();
  const { id } = core.createProject({ title: "Without skppy" });
  const job = scene.startSceneImport(core.saveInput(id, { filename: "modern-house-furnished.skp", mime: "", bytes: readFileSync(FIXTURE) }));
  assert.ok(job, "adding the .skp starts scene.import: a reader for .skp is registered");
  const done = await core.waitForJob(job.id);
  assert.equal(done.status, "succeeded", `${done.error} / ${done.reason}`);
  const revision = String(core.listArtifactsOfKind(id, "scene_revision")[0]?.meta.sceneRevision);
  const { json, findings } = readFolder(core.resolveInProject(id, `scenes/${revision}`));

  assert.equal(json.capabilities.sun, "unsupported-by-reader");
  assert.equal(json.sun, null);
  assert.equal(json.site, null);
  assert.ok(findings.some((finding) => finding.code === "sun-not-read" && finding.severity === "info"), "the info finding sun-not-read");
  // Without skppy the axis of the angle is SketchUp's default, and the scene says it was assumed.
  assert.equal(json.views[0]?.camera.fovAxis, "vertical");
  assert.ok(findings.some((finding) => finding.code === "fov-axis-assumed" && finding.severity === "info"), "the info finding fov-axis-assumed");
});
