// Issue #151 (M2 · Model views): each view knows its source, and what a change makes stale.
//
// The contract, exported from @renderism/core:
//
//   View gains   source: ModelViewSource | null   (null for an image view, as every view before)
//                revision: number                 (1 for a new view and for every image view)
//                holds: { code: string; message: string }[]   (for a model view; [] while nothing holds it)
//   type ModelViewSource = { kind: "model"; inputId; sceneRevision; savedViewId: string | null;
//     camera: Camera | null; aspect: [w, h] | null; visibility: { hiddenLayers: string[]; hiddenOccurrences: string[] } }
//
//   routeOf(view): "image" | "model"
//   addModelView(projectId, { inputId, sceneRevision, savedViewId | null, name, group, aspect | null }): View (or a Promise of it)
//     A model view's row: input_id NULL, rel_path "model-view/<view id>". Made from a saved view, its
//     visibility starts as that view's hidden layers and occurrences; camera stays null. Refused with
//     a plain message, nothing stored: another project's input, an input that is not a model file, a
//     revision with no published scene_revision of that input, a saved view not in that revision.
//   moveModelView(viewId, sceneRevision): View (or a Promise of it)
//   setModelVisibility(viewId, visibility, expectedRevision): View (or a Promise of it)
//     Refused, nothing stored, when the view's revision is not `expectedRevision`.
//   Every change of a model view's source writes the next row of `view_revisions` (revision 1 is
//   written when the view is added) and sets views.revision; each row stores the geometry_key and
//   camera_key (null while the camera is null). Every change emits views.updated.
//   Removing the model file keeps its views, each with the hold "source-missing", and starts no job.
//
//   whatIsStale(before: ViewKeys, after: ViewKeys): { confirmation, drafts, approvals, crossView }
//   type ViewKeys = { geometryKey: string; cameraKey: string | null; lookKey: string | null; evidenceKey: string | null }
//
// The migration is tested in migration-model-views.test.ts.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { addImageView, GARDEN_SIDE, newRevisionName, projectWithModel, publishRevision, SCENE_1 } from "./support/model-scene.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-model-views-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("../src/index.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

type Group = "exterior" | "interior";
type Visibility = { hiddenLayers: string[]; hiddenOccurrences: string[] };
type Source = {
  kind: "model"; inputId: string; sceneRevision: string; savedViewId: string | null;
  camera: unknown; aspect: [number, number] | null; visibility: Visibility;
};
type View = {
  id: string; projectId: string; inputId: string | null; relPath: string; name: string; group: Group | null;
  position: number; included: boolean; source: Source | null; revision: number; holds?: { code: string; message: string }[];
};
type AddInput = { inputId: string; sceneRevision: string; savedViewId: string | null; name: string; group: Group | null; aspect: [number, number] | null };
type Keys = { geometryKey: string; cameraKey: string | null; lookKey: string | null; evidenceKey: string | null };
type Stale = { confirmation: boolean; drafts: boolean; approvals: boolean; crossView: boolean };
/** The functions of this issue, typed here so that this file loads (and fails per test) before they exist. */
const mv = core as unknown as {
  listViews(projectId: string): View[];
  getView(viewId: string): View | undefined;
  updateView(viewId: string, patch: { name?: string; group?: Group }): View;
  reorderViews(projectId: string, ids: string[]): View[];
  routeOf(view: View): "image" | "model";
  addModelView(projectId: string, input: AddInput): View | Promise<View>;
  moveModelView(viewId: string, sceneRevision: string): View | Promise<View>;
  setModelVisibility(viewId: string, visibility: Visibility, expectedRevision: number): View | Promise<View>;
  whatIsStale(before: Keys, after: Keys): Stale;
};

type RevisionRow = { project_id: string; view_id: string; revision: number; source: string; geometry_key: string; camera_key: string | null };
const revisionRows = (viewId: string): RevisionRow[] =>
  core.db().$client.prepare("SELECT * FROM view_revisions WHERE view_id = ? ORDER BY revision").all(viewId) as RevisionRow[];
const allRevisionRows = () => (core.db().$client.prepare("SELECT COUNT(*) AS n FROM view_revisions").get() as { n: number }).n;
const KEY = /^[0-9a-f]{16}$/;

const fromSaved = (model: { id: string }, sceneRevision: string, savedViewId: string | null, name = "Street", group: Group | null = "exterior"): AddInput =>
  ({ inputId: model.id, sceneRevision, savedViewId, name, group, aspect: null });

// ---------------------------------------------------------------------------------------------
// Adding a model view
// ---------------------------------------------------------------------------------------------

test("addModelView from a published revision's saved view \"Scene 1\" creates a view with route model, revision 1, savedViewId set, camera null and the saved view's hidden layers", async () => {
  const { projectId, model, sceneRevision } = await projectWithModel(core, "From Scene 1");
  const view = await mv.addModelView(projectId, fromSaved(model, sceneRevision, SCENE_1.id, "Street corner"));

  assert.equal(mv.routeOf(view), "model");
  assert.equal(view.revision, 1);
  assert.equal(view.inputId, null, "a model view's row has no input: one model file has many views");
  assert.equal(view.relPath, `model-view/${view.id}`);
  assert.equal(view.name, "Street corner");
  assert.equal(view.group, "exterior");
  assert.deepEqual(view.source, {
    kind: "model", inputId: model.id, sceneRevision, savedViewId: SCENE_1.id, camera: null, aspect: null,
    visibility: { hiddenLayers: ["Furniture"], hiddenOccurrences: ["occurrence-1"] },
  });

  const listed = mv.listViews(projectId);
  assert.deepEqual(listed.map((v) => v.id), [view.id], "the view is in the shot list, and the model file gives no view of its own");
  assert.equal(mv.routeOf(listed[0]!), "model");
  assert.deepEqual(listed[0]!.source, view.source, "the source is stored, not only returned");
  assert.equal(mv.getView(view.id)?.revision, 1);

  const rows = revisionRows(view.id);
  assert.deepEqual(rows.map((row) => [row.project_id, row.revision]), [[projectId, 1]], "revision 1 is written when the view is added");
  assert.match(rows[0]!.geometry_key, KEY);
  assert.equal(rows[0]!.camera_key, null, "no camera, so no camera key");
  assert.deepEqual(JSON.parse(rows[0]!.source), view.source);
});

test("addModelView without a saved view creates a model view with empty visibility, no camera and no saved view", async () => {
  const { projectId, model, sceneRevision } = await projectWithModel(core, "Placed by hand");
  const view = await mv.addModelView(projectId, { ...fromSaved(model, sceneRevision, null, "Courtyard", "interior"), aspect: [3, 2] });
  assert.equal(mv.routeOf(view), "model");
  assert.equal(view.revision, 1);
  assert.deepEqual(view.source, {
    kind: "model", inputId: model.id, sceneRevision, savedViewId: null, camera: null, aspect: [3, 2],
    visibility: { hiddenLayers: [], hiddenOccurrences: [] },
  });
  assert.equal(view.group, "interior");
});

test("two model views made from the same saved view coexist with different ids; renaming or regrouping one leaves the other's name, group and revision unchanged", async () => {
  const { projectId, model, sceneRevision } = await projectWithModel(core, "Two of one saved view");
  const first = await mv.addModelView(projectId, fromSaved(model, sceneRevision, GARDEN_SIDE.id, "Garden", "exterior"));
  const second = await mv.addModelView(projectId, fromSaved(model, sceneRevision, GARDEN_SIDE.id, "Garden, wide", "exterior"));
  assert.notEqual(first.id, second.id);
  assert.deepEqual(mv.listViews(projectId).map((v) => v.id), [first.id, second.id], "both are listed, in the order they were added");
  assert.equal(revisionRows(first.id)[0]!.geometry_key, revisionRows(second.id)[0]!.geometry_key, "the same scene and visibility give the same geometry key");

  mv.updateView(first.id, { name: "Garden terrace" });
  mv.updateView(first.id, { group: "interior" });
  const [a, b] = [mv.getView(first.id)!, mv.getView(second.id)!];
  assert.deepEqual([a.name, a.group, a.revision], ["Garden terrace", "interior", 1], "a name and a group are not the source: the revision stays");
  assert.deepEqual([b.name, b.group, b.revision], ["Garden, wide", "exterior", 1]);
  assert.equal(revisionRows(first.id).length, 1);
  assert.equal(revisionRows(second.id).length, 1);
});

test("addModelView refuses another project's input, an image input, an unpublished revision and an unknown saved view, each with its own message, and stores nothing", async () => {
  const { projectId, model, sceneRevision } = await projectWithModel(core, "Refusals");
  const image = addImageView(core, projectId);
  const elsewhere = await projectWithModel(core, "Another project");
  // A revision published for another model file of the same project is not a revision of this one.
  const otherModel = core.saveInput(projectId, { filename: "annex.skp", mime: "application/octet-stream", bytes: new Uint8Array([1, 2, 3]), kind: "model_3d" });
  const otherRevision = await publishRevision(core, projectId, otherModel);
  const before = mv.listViews(projectId).map((v) => v.id);
  const rowsBefore = allRevisionRows();

  const cases: [string, AddInput][] = [
    ["another project's input", fromSaved(elsewhere.model, elsewhere.sceneRevision, SCENE_1.id)],
    ["an image input", fromSaved(image, sceneRevision, SCENE_1.id)],
    ["an unpublished revision", fromSaved(model, newRevisionName(), SCENE_1.id)],
    ["an unknown saved view", fromSaved(model, sceneRevision, "view-nowhere")],
  ];
  const messages: string[] = [];
  for (const [what, input] of cases) {
    await assert.rejects(async () => mv.addModelView(projectId, input), (error: unknown) => {
      assert.ok(error instanceof Error, what);
      assert.ok(error.message.trim().length > 0, `${what}: refused with a message`);
      messages.push(error.message);
      return true;
    }, `${what} is refused`);
    assert.deepEqual(mv.listViews(projectId).map((v) => v.id), before, `${what}: no view was stored`);
    assert.equal(allRevisionRows(), rowsBefore, `${what}: no revision was stored`);
  }
  assert.equal(new Set(messages).size, cases.length, `each refusal has its own message:\n${messages.join("\n")}`);

  await assert.rejects(async () => mv.addModelView(projectId, fromSaved(model, otherRevision, SCENE_1.id)), "a revision of another model file is refused");
  assert.deepEqual(mv.listViews(projectId).map((v) => v.id), before);
});

// ---------------------------------------------------------------------------------------------
// The image list and the model file
// ---------------------------------------------------------------------------------------------

test("regression guard on syncViews: uploading or removing an image file never removes or reorders a model view", async () => {
  const { projectId, model, sceneRevision } = await projectWithModel(core, "Uploads around a model view");
  const street = addImageView(core, projectId, "street-side.png");
  const modelView = await mv.addModelView(projectId, fromSaved(model, sceneRevision, SCENE_1.id, "Model street"));
  const order = () => mv.listViews(projectId).map((v) => v.name);
  assert.deepEqual(order(), ["Street side", "Model street"]);

  addImageView(core, projectId, "from-above.png");
  assert.deepEqual(order(), ["Street side", "Model street", "From above"], "a new upload comes last; the model view keeps its place");

  core.deleteInput(street.id);
  assert.deepEqual(order(), ["Model street", "From above"], "the removed upload's view leaves; the model view stays");
  const kept = mv.getView(modelView.id)!;
  assert.equal(mv.routeOf(kept), "model");
  assert.equal(kept.revision, 1);
  assert.deepEqual(kept.source, modelView.source);
});

test("removing the model file gives each of its views the hold source-missing and starts no job; the views and their records stay", async () => {
  const { projectId, model, sceneRevision } = await projectWithModel(core, "Model file removed");
  const annex = core.saveInput(projectId, { filename: "annex.skp", mime: "application/octet-stream", bytes: new Uint8Array([4, 5, 6]), kind: "model_3d" });
  const annexRevision = await publishRevision(core, projectId, annex);
  const a = await mv.addModelView(projectId, fromSaved(model, sceneRevision, SCENE_1.id, "Street"));
  const b = await mv.addModelView(projectId, fromSaved(model, sceneRevision, null, "By hand"));
  const other = await mv.addModelView(projectId, fromSaved(annex, annexRevision, GARDEN_SIDE.id, "Annex garden"));
  assert.deepEqual(mv.getView(a.id)!.holds, [], "nothing holds a view whose model file is there");
  const jobsBefore = core.listJobs(projectId, 1000).length;

  core.deleteInput(model.id);

  const views = mv.listViews(projectId);
  assert.deepEqual(views.map((v) => v.id), [a.id, b.id, other.id], "the views stay in the list, in their order");
  for (const view of [a, b]) {
    const listed = views.find((v) => v.id === view.id)!;
    const hold = listed.holds?.find((candidate) => candidate.code === "source-missing");
    assert.ok(hold, `${view.name} has the hold source-missing: ${JSON.stringify(listed.holds)}`);
    assert.ok(hold.message.trim().length > 0, "the hold says what happened");
    assert.equal(revisionRows(view.id).length, 1, `${view.name}: its earlier records stay`);
  }
  assert.deepEqual(views.find((v) => v.id === other.id)!.holds, [], "a view of another model file is not held");
  assert.equal(core.listJobs(projectId, 1000).length, jobsBefore, "no job was started");
});

test("a project with only one interior model view lists it, stores its group and orders it; an exterior image view added later follows the image route unchanged", async () => {
  const { projectId, model, sceneRevision } = await projectWithModel(core, "Only an interior");
  const kitchen = await mv.addModelView(projectId, fromSaved(model, sceneRevision, SCENE_1.id, "Kitchen", "interior"));
  assert.deepEqual(mv.listViews(projectId).map((v) => [v.id, v.group]), [[kitchen.id, "interior"]]);
  assert.deepEqual(mv.reorderViews(projectId, [kitchen.id]).map((v) => v.id), [kitchen.id]);

  const street = addImageView(core, projectId, "street-side.png");
  const image = mv.listViews(projectId).find((v) => v.inputId === street.id)!;
  mv.updateView(image.id, { group: "exterior" });
  mv.reorderViews(projectId, [image.id, kitchen.id]);

  const [first, second] = mv.listViews(projectId);
  assert.deepEqual([first!.id, first!.group, mv.routeOf(first!)], [image.id, "exterior", "image"]);
  assert.equal(first!.relPath, street.relPath, "an image view is still rendered from its upload");
  assert.equal(first!.source, null);
  assert.equal(first!.revision, 1);
  assert.deepEqual([second!.id, second!.group, mv.routeOf(second!)], [kitchen.id, "interior", "model"]);
});

// ---------------------------------------------------------------------------------------------
// Changes of a model view's source
// ---------------------------------------------------------------------------------------------

test("changing a model view's hidden layers writes revision 2 with a new geometryKey, and whatIsStale says everything is stale for that change", async () => {
  const { projectId, model, sceneRevision } = await projectWithModel(core, "Hide a layer");
  const view = await mv.addModelView(projectId, fromSaved(model, sceneRevision, GARDEN_SIDE.id, "Garden"));
  const changed = await mv.setModelVisibility(view.id, { hiddenLayers: ["Furniture"], hiddenOccurrences: [] }, 1);

  assert.equal(changed.revision, 2);
  assert.deepEqual(changed.source?.visibility, { hiddenLayers: ["Furniture"], hiddenOccurrences: [] });
  assert.equal(changed.source?.sceneRevision, sceneRevision);
  assert.equal(changed.source?.savedViewId, GARDEN_SIDE.id);
  assert.equal(mv.getView(view.id)?.revision, 2, "views.revision is updated");

  const rows = revisionRows(view.id);
  assert.deepEqual(rows.map((row) => row.revision), [1, 2]);
  assert.match(rows[1]!.geometry_key, KEY);
  assert.notEqual(rows[1]!.geometry_key, rows[0]!.geometry_key, "hiding a layer changes the geometry key");
  assert.deepEqual(JSON.parse(rows[1]!.source).visibility, { hiddenLayers: ["Furniture"], hiddenOccurrences: [] });
  assert.deepEqual(JSON.parse(rows[0]!.source).visibility, { hiddenLayers: [], hiddenOccurrences: [] }, "revision 1 is kept as it was");

  const before = { geometryKey: rows[0]!.geometry_key, cameraKey: rows[0]!.camera_key, lookKey: null, evidenceKey: null };
  const after = { geometryKey: rows[1]!.geometry_key, cameraKey: rows[1]!.camera_key, lookKey: null, evidenceKey: null };
  assert.deepEqual(mv.whatIsStale(before, after), { confirmation: true, drafts: true, approvals: true, crossView: true });
});

test("setModelVisibility with a revision that is no longer the view's is refused and stores nothing", async () => {
  const { projectId, model, sceneRevision } = await projectWithModel(core, "Out of date");
  const view = await mv.addModelView(projectId, fromSaved(model, sceneRevision, GARDEN_SIDE.id));
  await mv.setModelVisibility(view.id, { hiddenLayers: ["Furniture"], hiddenOccurrences: [] }, 1);
  await assert.rejects(async () => mv.setModelVisibility(view.id, { hiddenLayers: [], hiddenOccurrences: ["occurrence-0"] }, 1));
  assert.equal(mv.getView(view.id)?.revision, 2);
  assert.deepEqual(mv.getView(view.id)?.source?.visibility, { hiddenLayers: ["Furniture"], hiddenOccurrences: [] });
  assert.equal(revisionRows(view.id).length, 2);
});

test("moveModelView to another published revision of the same model file writes the next revision with a new geometry key; an unpublished revision is refused", async () => {
  const { projectId, model, sceneRevision } = await projectWithModel(core, "New revision");
  const view = await mv.addModelView(projectId, fromSaved(model, sceneRevision, SCENE_1.id));
  const next = await publishRevision(core, projectId, model);

  await assert.rejects(async () => mv.moveModelView(view.id, newRevisionName()), "a revision that was never published is refused");
  assert.equal(mv.getView(view.id)?.revision, 1);
  assert.equal(revisionRows(view.id).length, 1);

  const moved = await mv.moveModelView(view.id, next);
  assert.equal(moved.revision, 2);
  assert.equal(moved.source?.sceneRevision, next);
  assert.deepEqual(moved.source?.visibility, view.source?.visibility, "the visibility goes with the view");
  const rows = revisionRows(view.id);
  assert.deepEqual(rows.map((row) => row.revision), [1, 2]);
  assert.notEqual(rows[1]!.geometry_key, rows[0]!.geometry_key);
});

test("every change of a model view emits views.updated with the whole list", async () => {
  const { projectId, model, sceneRevision } = await projectWithModel(core, "Events");
  const events: { type: string; views?: View[] }[] = [];
  const stop = core.subscribe(projectId, (event) => events.push(event as { type: string; views?: View[] }));
  try {
    const view = await mv.addModelView(projectId, fromSaved(model, sceneRevision, GARDEN_SIDE.id));
    const added = events.filter((event) => event.type === "views.updated").at(-1);
    assert.deepEqual(added?.views?.map((v) => v.id), [view.id], "adding emits the list with the new view");

    const count = events.length;
    await mv.setModelVisibility(view.id, { hiddenLayers: ["Furniture"], hiddenOccurrences: [] }, 1);
    const changed = events.slice(count).filter((event) => event.type === "views.updated").at(-1);
    assert.equal(changed?.views?.[0]?.revision, 2, "a change of visibility emits the list with the new revision");

    const moved = events.length;
    await mv.moveModelView(view.id, await publishRevision(core, projectId, model));
    assert.equal(events.slice(moved).filter((event) => event.type === "views.updated").at(-1)?.views?.[0]?.revision, 3);
  } finally {
    stop();
  }
});

// ---------------------------------------------------------------------------------------------
// What a change makes stale
// ---------------------------------------------------------------------------------------------

const keys: Keys = { geometryKey: "aaaaaaaaaaaaaaaa", cameraKey: "bbbbbbbbbbbbbbbb", lookKey: "cccccccccccccccc", evidenceKey: "dddddddddddddddd" };
const NONE: Stale = { confirmation: false, drafts: false, approvals: false, crossView: false };

test("whatIsStale: a change of geometryKey (and so of cameraKey) makes everything stale", () => {
  assert.deepEqual(mv.whatIsStale(keys, { ...keys, geometryKey: "1111111111111111", cameraKey: "2222222222222222" }), { confirmation: true, drafts: true, approvals: true, crossView: true });
  const noCamera = { ...keys, cameraKey: null };
  assert.deepEqual(mv.whatIsStale(noCamera, { ...noCamera, geometryKey: "1111111111111111" }), { confirmation: true, drafts: true, approvals: true, crossView: true }, "also while the view has no camera");
});

test("whatIsStale: a change of cameraKey only makes confirmation, drafts and approvals stale, not the cross-view checks", () => {
  assert.deepEqual(mv.whatIsStale(keys, { ...keys, cameraKey: "2222222222222222" }), { confirmation: true, drafts: true, approvals: true, crossView: false });
  assert.deepEqual(mv.whatIsStale({ ...keys, cameraKey: null }, keys), { confirmation: true, drafts: true, approvals: true, crossView: false }, "a camera set for the first time");
});

test("whatIsStale for a change of lookKey alone returns confirmation false and drafts true (approvals and cross-view true)", () => {
  assert.deepEqual(mv.whatIsStale(keys, { ...keys, lookKey: "3333333333333333" }), { confirmation: false, drafts: true, approvals: true, crossView: true });
  assert.deepEqual(mv.whatIsStale({ ...keys, lookKey: null }, keys), { confirmation: false, drafts: true, approvals: true, crossView: true }, "a look set for the first time");
});

test("whatIsStale for a change of the evidence image alone returns confirmation true and drafts false (approvals and cross-view false)", () => {
  assert.deepEqual(mv.whatIsStale(keys, { ...keys, evidenceKey: "4444444444444444" }), { confirmation: true, drafts: false, approvals: false, crossView: false });
  assert.deepEqual(mv.whatIsStale({ ...keys, evidenceKey: null }, keys), { confirmation: true, drafts: false, approvals: false, crossView: false }, "evidence added for the first time");
});

test("whatIsStale: no change makes nothing stale, and two changes together make stale what either one does", () => {
  assert.deepEqual(mv.whatIsStale(keys, { ...keys }), NONE);
  assert.deepEqual(mv.whatIsStale({ ...keys, cameraKey: null, lookKey: null, evidenceKey: null }, { ...keys, cameraKey: null, lookKey: null, evidenceKey: null }), NONE);
  assert.deepEqual(mv.whatIsStale(keys, { ...keys, lookKey: "3333333333333333", evidenceKey: "4444444444444444" }), { confirmation: true, drafts: true, approvals: true, crossView: true });
  assert.deepEqual(mv.whatIsStale(keys, { ...keys, cameraKey: "2222222222222222", lookKey: "3333333333333333" }), { confirmation: true, drafts: true, approvals: true, crossView: true });
});
