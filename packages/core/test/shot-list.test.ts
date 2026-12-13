// Issue #39 (W1 · Shot list): one ordered list of the project's views that the user controls.
//
// The contract, exported from @renderism/core:
//
//   type View = {
//     id: string;              an identity of its own, kept when the view is renamed or moved
//     projectId: string;
//     inputId: string | null;  the uploaded file it comes from (null for views of other origins, later)
//     relPath: string;         the image the view is rendered from, as a path in the project; a
//                              render's meta.source is this path
//     name: string;            what the app and the agent call the view
//     group: "exterior" | "interior" | null;   null until someone sorts it
//     position: number;        its place in the list
//     included: boolean;       false when the user leaves it out
//     createdAt: number;
//   }
//
//   listViews(projectId): View[]
//     The shot list, in the list's order. Every view of the design (an input of kind "snapshot")
//     is in it exactly once; a project's existing uploads get theirs the first time it is read.
//
//   updateView(viewId, patch: { name?: string; group?: "exterior" | "interior"; included?: boolean }): View
//     A name is trimmed and holds 1 to 120 characters; anything else is refused with a message and
//     changes nothing. An unknown group is refused. An unknown view is refused ("not found").
//
//   reorderViews(projectId, viewIds: string[]): View[]
//     The new order: every view of the project exactly once. Anything else is refused and the
//     order stays as it was.
//
//   Every change to the list (a view added, removed, renamed, moved, sorted, left out) emits
//   { type: "views.updated", views: View[] } on the project's event bus, holding the whole list
//   in its order, so open pages update without a reload.
//
// A view's default name is its file's name without the extension, hyphens and underscores read as
// spaces, the first letter a capital: "street-side.jpg" is "Street side".
//
// The migration that adds the stored list is tested in migration-shot-list.test.ts.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "renderism-shot-list-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("../src/index.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

type Group = "exterior" | "interior";
type View = {
  id: string; projectId: string; inputId: string | null; relPath: string; name: string;
  group: Group | null; position: number; included: boolean; createdAt: number;
};
type ViewPatch = { name?: string; group?: Group; included?: boolean };
/** The shot list's functions, typed here so that this file loads (and fails per test) before they exist. */
const shot = core as unknown as {
  listViews(projectId: string): View[];
  updateView(viewId: string, patch: ViewPatch): View;
  reorderViews(projectId: string, viewIds: string[]): View[];
};

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
const SIZE = { width: 1480, height: 740 };

function projectWith(filenames: string[], title = "Shot list") {
  const projectId = core.createProject({ title }).id;
  const inputs = filenames.map((filename) => core.saveInput(projectId, { filename, mime: "image/jpeg", bytes: JPEG, kind: "snapshot", size: SIZE }));
  return { projectId, inputs };
}

const names = (projectId: string) => shot.listViews(projectId).map((view) => view.name);
const ids = (projectId: string) => shot.listViews(projectId).map((view) => view.id);
const viewOf = (projectId: string, inputId: string) => {
  const view = shot.listViews(projectId).find((candidate) => candidate.inputId === inputId);
  assert.ok(view, `input ${inputId} has a view in the list`);
  return view;
};

/** Collect the shot-list events a change emits. */
function eventsDuring(projectId: string, change: () => void): { type: string; views?: View[] }[] {
  const seen: { type: string; views?: View[] }[] = [];
  const stop = core.subscribe(projectId, (event) => seen.push(event as { type: string; views?: View[] }));
  try {
    change();
  } finally {
    stop();
  }
  return seen.filter((event) => event.type === "views.updated");
}

// ---------------------------------------------------------------------------------------------
// The list: every view of the design, in upload order by default, each with a name.
// ---------------------------------------------------------------------------------------------

test("shot list: every uploaded view of the design is in the list once, in the order it was added, named after its file", () => {
  const { projectId, inputs } = projectWith(["street-side.jpg", "from-above.jpg", "garden-side.jpg"]);
  const views = shot.listViews(projectId);
  assert.deepEqual(views.map((view) => view.inputId), inputs.map((input) => input.id), "one view per upload, in upload order");
  assert.deepEqual(views.map((view) => view.relPath), inputs.map((input) => input.relPath), "each view is rendered from its upload");
  assert.deepEqual(views.map((view) => view.name), ["Street side", "From above", "Garden side"]);
  for (const view of views) {
    assert.equal(view.projectId, projectId);
    assert.equal(view.included, true, `${view.name} is included until the user leaves it out`);
    assert.equal(view.group, null, `${view.name} is in no group until someone sorts it`);
  }
  assert.equal(new Set(views.map((view) => view.id)).size, 3, "each view has its own id");
});

test("shot list: a default name drops the extension, reads hyphens and underscores as spaces and starts with a capital", () => {
  const { projectId } = projectWith(["front view.jpg", "living_room_02.png", "Haus Süd-Ansicht.webp", "IMG 2041.JPG"]);
  assert.deepEqual(names(projectId), ["Front view", "Living room 02", "Haus Süd Ansicht", "IMG 2041"]);
});

test("shot list: style references and model files are not views", () => {
  const projectId = core.createProject({ title: "Not views" }).id;
  core.saveInput(projectId, { filename: "mood.jpg", mime: "image/jpeg", bytes: JPEG, kind: "reference" });
  core.saveInput(projectId, { filename: "house.skp", mime: "", bytes: new Uint8Array(64) });
  const street = core.saveInput(projectId, { filename: "street-side.jpg", mime: "image/jpeg", bytes: JPEG, kind: "snapshot" });
  assert.deepEqual(shot.listViews(projectId).map((view) => view.inputId), [street.id]);
});

test("shot list: a project without views has an empty list", () => {
  const projectId = core.createProject({ title: "Empty" }).id;
  assert.deepEqual(shot.listViews(projectId), []);
});

test("shot list: a view added later goes to the end of the list, after views the user has moved", () => {
  const { projectId, inputs } = projectWith(["street-side.jpg", "from-above.jpg"]);
  shot.reorderViews(projectId, [viewOf(projectId, inputs[1]!.id).id, viewOf(projectId, inputs[0]!.id).id]);
  core.saveInput(projectId, { filename: "garden-side.jpg", mime: "image/jpeg", bytes: JPEG, kind: "snapshot" });
  assert.deepEqual(names(projectId), ["From above", "Street side", "Garden side"]);
});

test("shot list: removing an upload removes its view, and the others keep their order", () => {
  const { projectId, inputs } = projectWith(["street-side.jpg", "from-above.jpg", "garden-side.jpg"]);
  shot.reorderViews(projectId, [inputs[2]!, inputs[0]!, inputs[1]!].map((input) => viewOf(projectId, input.id).id));
  core.deleteInput(inputs[0]!.id);
  assert.deepEqual(names(projectId), ["Garden side", "From above"]);
});

test("shot list: a view made a style reference leaves the list; made a view of the design again, it comes back at the end", () => {
  const { projectId, inputs } = projectWith(["street-side.jpg", "from-above.jpg"]);
  core.setInputKind(inputs[0]!.id, "reference");
  assert.deepEqual(names(projectId), ["From above"]);
  core.setInputKind(inputs[0]!.id, "snapshot");
  assert.deepEqual(names(projectId), ["From above", "Street side"]);
});

// ---------------------------------------------------------------------------------------------
// Renaming: the identity stays, the name changes, and it survives a reload.
// ---------------------------------------------------------------------------------------------

test("rename: a view keeps its id and its image when renamed, and the new name survives a reload", () => {
  const { projectId, inputs } = projectWith(["street-side.jpg", "from-above.jpg"]);
  const before = viewOf(projectId, inputs[0]!.id);
  const renamed = shot.updateView(before.id, { name: "  Entrance court  " });
  assert.equal(renamed.id, before.id, "the identity survives renaming");
  assert.equal(renamed.relPath, before.relPath, "renders still find their view by its image");
  assert.equal(renamed.name, "Entrance court", "the name is trimmed");

  core.closeDb(); // the next read opens the database again, as after a restart
  assert.deepEqual(names(projectId), ["Entrance court", "From above"]);
  assert.equal(ids(projectId)[0], before.id);
});

test("rename: a name of 120 characters is kept whole; 121 characters, an empty name and a name of spaces are refused, and nothing changes", () => {
  const { projectId, inputs } = projectWith(["street-side.jpg"]);
  const view = viewOf(projectId, inputs[0]!.id);
  const longest = "A".repeat(120);
  assert.equal(shot.updateView(view.id, { name: longest }).name, longest);
  for (const name of ["A".repeat(121), "", "   "]) {
    assert.throws(() => shot.updateView(view.id, { name }), (error: unknown) => error instanceof Error && error.message.trim().length > 0, `${JSON.stringify(name)} is refused with a message`);
    assert.equal(viewOf(projectId, inputs[0]!.id).name, longest, `${JSON.stringify(name)} changed nothing`);
  }
});

test("rename: a view that does not exist is refused", () => {
  assert.throws(() => shot.updateView("no-such-view-0000", { name: "Somewhere" }), /not found/i);
});

// ---------------------------------------------------------------------------------------------
// Reordering: the user's order, kept across a reload; a wrong order changes nothing.
// ---------------------------------------------------------------------------------------------

test("reorder: the views take the order given, and keep it after a reload", () => {
  const { projectId, inputs } = projectWith(["street-side.jpg", "from-above.jpg", "garden-side.jpg"]);
  const [street, above, garden] = inputs.map((input) => viewOf(projectId, input.id).id) as [string, string, string];
  const returned = shot.reorderViews(projectId, [garden, street, above]);
  assert.deepEqual(returned.map((view) => view.id), [garden, street, above], "the new list is returned in its order");
  core.closeDb();
  assert.deepEqual(ids(projectId), [garden, street, above]);
  assert.deepEqual(names(projectId), ["Garden side", "Street side", "From above"]);
});

test("reorder: an order that leaves a view out, names one twice, names an unknown view or a view of another project is refused, and the order stays", () => {
  const { projectId, inputs } = projectWith(["street-side.jpg", "from-above.jpg", "garden-side.jpg"]);
  const other = projectWith(["elsewhere.jpg"], "Another project");
  const [street, above, garden] = inputs.map((input) => viewOf(projectId, input.id).id) as [string, string, string];
  shot.reorderViews(projectId, [above, garden, street]);
  const foreign = viewOf(other.projectId, other.inputs[0]!.id).id;
  for (const [what, order] of [
    ["one view left out", [above, garden]],
    ["one view twice", [above, garden, street, street]],
    ["one view twice instead of another", [above, above, street]],
    ["an unknown view", [above, garden, street, "no-such-view-0000"]],
    ["a view of another project", [above, garden, foreign]],
    ["nothing", []],
  ] as const) {
    assert.throws(() => shot.reorderViews(projectId, [...order]), (error: unknown) => error instanceof Error && error.message.trim().length > 0, `${what}: refused with a message`);
    assert.deepEqual(ids(projectId), [above, garden, street], `${what}: the order is unchanged`);
  }
  assert.deepEqual(ids(other.projectId), [foreign], "the other project's list is untouched");
});

// ---------------------------------------------------------------------------------------------
// Groups and leaving out.
// ---------------------------------------------------------------------------------------------

test("groups: a view is sorted as exterior or interior, which survives a reload; any other group is refused", () => {
  const { projectId, inputs } = projectWith(["street-side.jpg", "living-room.jpg"]);
  const street = viewOf(projectId, inputs[0]!.id);
  const living = viewOf(projectId, inputs[1]!.id);
  assert.equal(shot.updateView(street.id, { group: "exterior" }).group, "exterior");
  assert.equal(shot.updateView(living.id, { group: "interior" }).group, "interior");
  assert.throws(() => shot.updateView(living.id, { group: "garden" as Group }));
  core.closeDb();
  assert.deepEqual(shot.listViews(projectId).map((view) => [view.name, view.group]), [["Street side", "exterior"], ["Living room", "interior"]]);
});

test("leave out: a view left out stays in the list, in its place, marked as not included, after a reload; it can be included again", () => {
  const { projectId, inputs } = projectWith(["street-side.jpg", "from-above.jpg", "garden-side.jpg"]);
  const above = viewOf(projectId, inputs[1]!.id);
  assert.equal(shot.updateView(above.id, { included: false }).included, false);
  core.closeDb();
  assert.deepEqual(shot.listViews(projectId).map((view) => [view.name, view.included]), [["Street side", true], ["From above", false], ["Garden side", true]]);
  assert.equal(shot.updateView(above.id, { included: true }).included, true);
  assert.equal(viewOf(projectId, inputs[1]!.id).included, true);
});

test("one change at a time: renaming does not change the group, the place or whether the view is included", () => {
  const { projectId, inputs } = projectWith(["street-side.jpg", "from-above.jpg"]);
  const above = viewOf(projectId, inputs[1]!.id);
  shot.updateView(above.id, { group: "exterior", included: false });
  shot.updateView(above.id, { name: "Bird's-eye" });
  assert.deepEqual(shot.listViews(projectId).map((view) => [view.name, view.group, view.included]), [["Street side", null, true], ["Bird's-eye", "exterior", false]]);
});

// ---------------------------------------------------------------------------------------------
// Open pages are told: each change emits the whole list in its order.
// ---------------------------------------------------------------------------------------------

test("events: renaming, sorting, leaving out, reordering, adding and removing a view each emit the whole list in its new order", () => {
  const { projectId, inputs } = projectWith(["street-side.jpg", "from-above.jpg"]);
  const street = viewOf(projectId, inputs[0]!.id);
  const above = viewOf(projectId, inputs[1]!.id);
  let added: { id: string } | undefined;
  const changes: [string, () => void][] = [
    ["rename", () => void shot.updateView(street.id, { name: "Entrance court" })],
    ["group", () => void shot.updateView(street.id, { group: "exterior" })],
    ["leave out", () => void shot.updateView(above.id, { included: false })],
    ["reorder", () => void shot.reorderViews(projectId, [above.id, street.id])],
    ["add", () => void (added = core.saveInput(projectId, { filename: "garden-side.jpg", mime: "image/jpeg", bytes: JPEG, kind: "snapshot" }))],
    ["remove", () => core.deleteInput(added!.id)],
  ];
  for (const [what, change] of changes) {
    const events = eventsDuring(projectId, change);
    assert.ok(events.length >= 1, `${what}: a views.updated event is emitted`);
    assert.deepEqual(events.at(-1)!.views, shot.listViews(projectId), `${what}: the event holds the whole list, in its order`);
  }
});

test("rename after removal: once its upload is removed, the view cannot be renamed, sorted or left out, and does not come back", () => {
  const { projectId, inputs } = projectWith(["street-side.jpg", "from-above.jpg"]);
  const street = viewOf(projectId, inputs[0]!.id);
  core.deleteInput(inputs[0]!.id);
  for (const patch of [{ name: "Entrance court" }, { group: "exterior" as const }, { included: false }]) {
    assert.throws(() => shot.updateView(street.id, patch), /not found/i, `${JSON.stringify(patch)} is refused`);
    assert.deepEqual(names(projectId), ["From above"], `${JSON.stringify(patch)}: the removed view did not come back`);
  }
});
