// Issue #152: the fixture imported where skppy cannot run (RENDERISM_SKPPY_PYTHON names a file that is not
// there). The import goes on without the sun and site settings, and says what it could not read. The
// contract is at the top of skp-scene.test.ts; beside it, the import then has the info finding "sun-not-read".
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { FIXTURE } from "./support/skp-files.ts";
import { imported, PATIENT, temporaryData } from "./support/skp-scene.ts";
import { box, changeScene, KEEPS, m, newModel } from "./support/skp-writer.ts";

const { dir, remove } = temporaryData("skp-scene-without-skppy");
process.env.RENDERISM_SKPPY_PYTHON = join(dir, "no-python");
const core = await import("@renderism/core");
after(() => {
  core.closeDb();
  remove();
});

test("with RENDERISM_SKPPY_PYTHON pointing at a missing file, the fixture still publishes, with capabilities.sun = \"unsupported-by-reader\"", PATIENT, async () => {
  const { json, findings } = await imported(readFileSync(FIXTURE));

  assert.equal(json.capabilities.sun, "unsupported-by-reader");
  assert.equal(json.sun, null);
  assert.equal(json.site, null);
  assert.ok(findings.some((finding) => finding.code === "sun-not-read" && finding.severity === "info"), "the info finding sun-not-read");
  // Without skppy the axis of the angle is SketchUp's default, and the scene says it was assumed.
  assert.equal(json.views[0]?.camera.fovAxis, "vertical");
  assert.ok(findings.some((finding) => finding.code === "fov-axis-assumed" && finding.severity === "info"), "the info finding fov-axis-assumed");
});

test("without skppy a view that keeps its section cuts, in a model with section planes, gets the hold section-plane-unapplied; a view that keeps none does not", PATIENT, async () => {
  const model = newModel();
  model.addGroup("Box", (group) => box(group, [1, 1, 1]));
  model.addSectionPlane(m(0, 0, 0.5), [0, 0, 1], { name: "Cut" });
  for (const name of ["Cut open", "Whole"]) model.addScene(name, m(2, -8, 1.6), m(2, 0, 0.5), { fov: 40 });
  changeScene(model, "Cut open", { keeps: KEEPS.camera | KEEPS.sectionPlanes });
  changeScene(model, "Whole", { keeps: KEEPS.camera });
  const { json, findings } = await imported(model.toBytes());
  const cut = json.views.find((view) => view.name === "Cut open");
  assert.ok(cut);
  assert.deepEqual(json.views.map((view) => view.sectionPlanes), [[], []]);
  assert.deepEqual(findings.filter(({ code }) => code === "section-plane-unapplied").map(({ severity, views }) => [severity, views]), [["hold", [cut.id]]]);
});

test("without skppy a model without section planes has no hold for them", PATIENT, async () => {
  const model = newModel();
  model.addGroup("Box", (group) => box(group, [1, 1, 1]));
  model.addScene("Street", m(2, -8, 1.6), m(2, 0, 0.5), { fov: 40 });
  changeScene(model, "Street", { keeps: KEEPS.camera | KEEPS.sectionPlanes });
  const { findings } = await imported(model.toBytes());
  assert.deepEqual(findings.filter(({ severity }) => severity === "hold"), []);
});
