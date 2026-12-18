// Issue #152: what a saved scene of SketchUp keeps beside its camera, in small files written here: section
// cuts, an angle measured over the width, and what it hides. The contract is at the top of skp-scene.test.ts.
//
// - An active cut through the whole model is a plane of the view, in metres. One inside a group, or one that
//   is not in the file, gives the view the hold section-plane-unapplied. Without skppy: skp-scene-without-skppy.test.ts.
//   Which side of the plane is taken away has no test: no file made by SketchUp with a cut was at hand to tell.
// - A scene that does not save what it hides shows the parts and the tags as they are in the file.
// - A scene that does save it says so of everything directly in the model: what it does not list, it shows, also
//   where that was hidden when the file was saved. Either the view shows it, or it has the hold
//   hidden-objects-unresolved; it is never left out without a word. What is hidden inside a group stays hidden.
// - A georeferenced file has its site. northDeg is the angle from the model's y axis to north, clockwise seen
//   from above (docs/skp-reader.md, #116).
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { type Folder, near, imported, PATIENT, type SceneFinding, showsAt, temporaryData, WITH_SKPPY } from "./support/skp-scene.ts";
import { box, changeScene, geoReference, KEEPS, m, newModel, type Point } from "./support/skp-writer.ts";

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

// ---------------------------------------------------------------------------------------------
// Shown by the scene, hidden when the file was saved

/** The names of the views that have the hold hidden-objects-unresolved. */
const heldViews = ({ json, findings }: Folder) =>
  json.views.filter(({ id }) => findings.some(({ code, severity, views }) => code === "hidden-objects-unresolved" && severity === "hold" && (views === "all" || views.includes(id)))).map(({ name }) => name);

/** The scene shows what stands at `x`, or it is held; no other view is held. */
function assertShownOrHeld(folder: Folder, scene: string, x: number) {
  const held = heldViews(folder);
  assert.ok(held.includes(scene) || showsAt(folder, scene, x), `"${scene}" leaves out what its scene shows, and nothing says so`);
  assert.deepEqual(held.filter((name) => name !== scene), [], "views that are held without a reason");
}

test("a group that was hidden when the file was saved, in a scene that keeps hidden objects and does not list it: the view shows it, or that view alone has the hold hidden-objects-unresolved", PATIENT, async () => {
  const [A, B] = [0, 10];
  const model = newModel();
  model.addGroup("Option A", (group) => box(group, [1, 1, 1]), { hidden: true, translation: m(A, 0, 0) });
  const a = model._root.order.at(-1)!;
  model.addGroup("Option B", (group) => box(group, [1, 1, 1]), { translation: m(B, 0, 0) });
  const b = model._root.order.at(-1)!;
  for (const name of ["Shows A", "Shows B", "As saved", "Keeps hidden faces only"]) model.addScene(name, EYE, TARGET, { fov: 40 });
  changeScene(model, "Shows A", { keeps: KEEPS.camera | KEEPS.hiddenObjects, hides: [b] });
  changeScene(model, "Shows B", { keeps: KEEPS.camera | KEEPS.hiddenObjects, hides: [a] });
  changeScene(model, "As saved", { keeps: KEEPS.camera });
  changeScene(model, "Keeps hidden faces only", { keeps: KEEPS.camera | KEEPS.hiddenGeometry });
  const folder = await imported(model.toBytes());
  assertShownOrHeld(folder, "Shows A", A);
  assert.equal(showsAt(folder, "Shows A", B), false, "B, which the scene hides");
  for (const name of ["Shows B", "As saved", "Keeps hidden faces only"]) assert.deepEqual([showsAt(folder, name, A), showsAt(folder, name, B)], [false, true], name);
});

test("a face that was hidden when the file was saved, in a scene that keeps hidden geometry and does not list it: the view shows it, or that view alone has the hold hidden-objects-unresolved", PATIENT, async () => {
  const [FACE, BOX] = [0, 10];
  const model = newModel();
  model.addFace([m(FACE, 0, 0), m(FACE + 1, 0, 0), m(FACE + 1, 0, 1), m(FACE, 0, 1)], { hidden: true });
  const face = model._root.order.at(-1)!;
  model.addGroup("Box", (group) => box(group, [1, 1, 1]), { translation: m(BOX, 0, 0) });
  for (const name of ["Shows the face", "Hides the face", "As saved", "Keeps hidden objects only"]) model.addScene(name, EYE, TARGET, { fov: 40 });
  changeScene(model, "Shows the face", { keeps: KEEPS.camera | KEEPS.hiddenGeometry });
  changeScene(model, "Hides the face", { keeps: KEEPS.camera | KEEPS.hiddenGeometry, hides: [face] });
  changeScene(model, "As saved", { keeps: KEEPS.camera });
  changeScene(model, "Keeps hidden objects only", { keeps: KEEPS.camera | KEEPS.hiddenObjects });
  const folder = await imported(model.toBytes());
  assertShownOrHeld(folder, "Shows the face", FACE);
  for (const name of ["Hides the face", "As saved", "Keeps hidden objects only"]) assert.deepEqual([showsAt(folder, name, FACE), showsAt(folder, name, BOX)], [false, true], name);
});

test("regression guard: a group and a face that are hidden inside a group stay hidden in a scene that keeps what it hides and does not list them, and give no hold", PATIENT, async () => {
  const [BOX, FACE, INNER] = [0, 10, 20];
  const model = newModel();
  model.addGroup("House", (group) => {
    box(group, [1, 1, 1]);
    group.addFace([m(FACE, 0, 0), m(FACE + 1, 0, 0), m(FACE + 1, 0, 1), m(FACE, 0, 1)], { hidden: true });
    group.addGroup("Inner", (inner) => box(inner, [1, 1, 1]), { hidden: true, translation: m(INNER, 0, 0) });
  });
  model.addScene("Street", EYE, TARGET, { fov: 40 });
  changeScene(model, "Street", { keeps: KEEPS.camera | KEEPS.hiddenGeometry | KEEPS.hiddenObjects });
  const folder = await imported(model.toBytes());
  assert.ok(folder.json.occurrences.some(({ name, hidden }) => name === "Inner" && hidden), "the inner group is there, hidden");
  assert.deepEqual([BOX, FACE, INNER].map((x) => showsAt(folder, "Street", x)), [true, false, false]);
  assert.deepEqual(holds(folder.findings), []);
});

// ---------------------------------------------------------------------------------------------
// The site of a georeferenced file

for (const [northDeg, where] of [[30, "to the right of the y axis"], [-60, "to the left of the y axis"]] as const) {
  test(`regression guard: a georeferenced file has its site, with north ${where} at northDeg ${northDeg}, and no finding that its location was not used`, WITH_SKPPY, async () => {
    const model = newModel();
    model.addGroup("Box", (group) => box(group, [1, 1, 1]));
    const angle = (northDeg * Math.PI) / 180;
    geoReference(model, { latitude: -33.8568, longitude: 151.2153, north: [Math.sin(angle), Math.cos(angle), 0] });
    const { json, record, findings } = await imported(model.toBytes());
    const site = json.site as { latitude: number; longitude: number; northDeg: number; provenance: string } | null;
    assert.ok(site, "scene.site is set");
    near(site.latitude, -33.8568, 1e-9, "latitude");
    near(site.longitude, 151.2153, 1e-9, "longitude");
    near(site.northDeg, northDeg, 1e-6, "northDeg");
    assert.equal(site.provenance, "source");
    assert.equal((record.settingsFromFile as { geoReferenced: boolean }).geoReferenced, true);
    assert.deepEqual(findings.filter(({ code }) => code === "location-not-used"), []);
  });
}
