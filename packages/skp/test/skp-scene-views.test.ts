// Issue #152: what a saved scene of SketchUp keeps beside its camera, in small files written here: section
// cuts, an angle measured over the width, and what it hides. The contract is at the top of skp-scene.test.ts.
//
// - An active cut through the whole model is a plane of the view, in metres. One inside a group, or one that
//   is not in the file, gives the view the hold section-plane-unapplied. Without skppy: skp-scene-without-skppy.test.ts.
//   Which side of the plane is taken away has no test: no file made by SketchUp with a cut was at hand to tell.
// - A scene that does not save what it hides shows the parts and the tags as they are in the file.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { near, imported, PATIENT, type SceneFinding, temporaryData, WITH_SKPPY } from "./support/skp-scene.ts";
import { box, changeScene, KEEPS, m, newModel, type Point } from "./support/skp-writer.ts";

const { remove } = temporaryData("skp-scene-views");
const core = await import("@renderism/core");
after(() => {
  core.closeDb();
  remove();
});

const EYE = m(2, -8, 1.6);
const TARGET = m(2, 0, 0.5);
const holds = (findings: SceneFinding[]) => findings.filter(({ severity }) => severity === "hold").map(({ code, views }) => [code, views]);

test("an active cut through the whole model is a plane of its view, at the right place in metres; a view with no cut switched on has none", WITH_SKPPY, async () => {
  const model = newModel();
  model.addGroup("Box", (group) => box(group, [4, 4, 4]));
  // A slanted plane through (2, 0, 0.5) m; the writer says which id the scene has to name.
  const through: Point = [2, 0, 0.5];
  const cut = model._root.addSectionPlane(m(...through), [1, 0, 1], { name: "Cut" });
  model._root.addSectionPlane(m(0, 3, 0), [0, 1, 0], { name: "Not switched on" });
  for (const name of ["Cut open", "Whole"]) model.addScene(name, EYE, TARGET, { fov: 40 });
  changeScene(model, "Cut open", { keeps: KEEPS.camera | KEEPS.sectionPlanes, cuts: [cut] });
  changeScene(model, "Whole", { keeps: KEEPS.camera | KEEPS.sectionPlanes });
  const { json, findings } = await imported(model.toBytes());

  const planes = (name: string) => json.views.find((view) => view.name === name)?.sectionPlanes as { point: number[]; normal: number[] }[];
  assert.equal(planes("Cut open").length, 1);
  const [{ point, normal }] = planes("Cut open") as [{ point: number[]; normal: number[] }];
  near(Math.abs(normal[0]! * Math.SQRT1_2 + normal[2]! * Math.SQRT1_2), 1, 1e-6, "the plane's direction, at length 1");
  near(Math.hypot(...normal), 1, 1e-6, "the normal's length");
  near(through.reduce((sum, value, i) => sum + (value - point[i]!) * normal[i]!, 0), 0, 0.001, "how far (2, 0, 0.5) m is from the plane");
  assert.deepEqual(planes("Whole"), []);
  assert.deepEqual(holds(findings), []);
});

test("an active cut that cannot be resolved, inside a group or not in the file, gives that view alone the hold section-plane-unapplied", WITH_SKPPY, async () => {
  const model = newModel();
  let inside = 0;
  model.addGroup("Box", (group) => {
    box(group, [4, 4, 4]);
    inside = group._editor.addSectionPlane(m(0, 0, 2), [0, 0, 1], { name: "In the group" });
  });
  for (const name of ["Cuts a group", "Cuts nothing known", "Whole"]) model.addScene(name, EYE, TARGET, { fov: 40 });
  changeScene(model, "Cuts a group", { keeps: KEEPS.camera | KEEPS.sectionPlanes, cuts: [inside] });
  changeScene(model, "Cuts nothing known", { keeps: KEEPS.camera | KEEPS.sectionPlanes, cuts: [999_999] });
  changeScene(model, "Whole", { keeps: KEEPS.camera | KEEPS.sectionPlanes });
  const { json, findings } = await imported(model.toBytes());
  const held = holds(findings);
  assert.ok(held.every(([code]) => code === "section-plane-unapplied"), JSON.stringify(held));
  const ids = ["Cuts a group", "Cuts nothing known"].map((name) => json.views.find((view) => view.name === name)?.id);
  assert.deepEqual(held.flatMap(([, views]) => views).sort(), ids.sort());
  assert.deepEqual(json.views.map((view) => view.sectionPlanes), [[], [], []]);
});

test("a camera whose field of view is horizontal has fovAxis horizontal and its angle as in the file; one beside it stays vertical", WITH_SKPPY, async () => {
  const model = newModel();
  model.addGroup("Box", (group) => box(group, [1, 1, 1]));
  for (const name of ["Wide", "Usual"]) model.addScene(name, EYE, TARGET, { fov: 60 });
  changeScene(model, "Wide", { keeps: KEEPS.camera, angleOverWidth: true });
  const { json, findings } = await imported(model.toBytes());
  assert.deepEqual(json.views.map(({ name, camera }) => [name, camera.fovAxis, camera.fovDeg]), [["Wide", "horizontal", 60], ["Usual", "vertical", 60]]);
  assert.deepEqual(findings.filter(({ code }) => code === "fov-axis-assumed"), []);
});

test("a placement hidden in SketchUp is in the scene, marked hidden, and the others are not", PATIENT, async () => {
  const model = newModel();
  model.addGroup("Shown", (group) => box(group, [1, 1, 1]));
  model.addGroup("Put away", (group) => box(group, [1, 1, 1]), { hidden: true, translation: m(3, 0, 0) });
  const { json } = await imported(model.toBytes());
  assert.deepEqual(json.occurrences.map(({ name, hidden }) => [name, hidden]), [["Shown", false], ["Put away", true]]);
});

test("a scene that does not save what it hides hides what the file has hidden, and nothing from the list it was left with", PATIENT, async () => {
  const model = newModel();
  const off = model.addLayer("Switched off", { hidden: true });
  const on = model.addLayer("On");
  model.addGroup("Survey", (group) => box(group, [1, 1, 1]), { layer: off });
  const shown = model._root.order.length;
  model.addGroup("Listed", (group) => box(group, [1, 1, 1]), { layer: on, translation: m(3, 0, 0) });
  const listed = model._root.order[shown];
  assert.ok(listed, "the id of the group");
  for (const name of ["Saves nothing", "Saves what it hides"]) model.addScene(name, EYE, TARGET, { fov: 40, hiddenLayers: [on] });
  changeScene(model, "Saves nothing", { keeps: KEEPS.camera, hides: [listed, 999_999] });
  changeScene(model, "Saves what it hides", { keeps: KEEPS.camera | KEEPS.tags | KEEPS.hiddenObjects, hides: [listed] });
  const { json, findings } = await imported(model.toBytes());
  const group = json.occurrences.find(({ name }) => name === "Listed");
  assert.deepEqual(json.views.map(({ name, hiddenLayers, hiddenOccurrences }) => [name, hiddenLayers, hiddenOccurrences]), [
    ["Saves nothing", ["Switched off"], []],
    ["Saves what it hides", ["On"], [group?.id]],
  ]);
  assert.deepEqual(holds(findings), [], "an id in a list that does not count is no hold");
});
