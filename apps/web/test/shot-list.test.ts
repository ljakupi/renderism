// Issue #39 (W1 · Shot list), the web app's side. The shot list itself (listViews, updateView,
// reorderViews, the "views.updated" event) is @renderism/core's: packages/core/test/shot-list.test.ts.
//
// The contract of the app:
//
//   GET   /api/projects/<id>/state      the page's state gains `views`: the shot list (View[]), in its order.
//
//   PATCH /api/views/<viewId>           { name?: string, group?: "exterior" | "interior", included?: boolean }
//                                       -> 200 { view }. A name is trimmed, 1 to 120 characters. An invalid
//                                       body is refused with 400 and { error }; an unknown view with a 4xx
//                                       and { error }. A refusal changes nothing.
//
//   PATCH /api/projects/<id>/views      { order: string[] }  (view ids, every view of the project once)
//                                       -> 200 { views } in the new order. Any other order is refused with
//                                       a 4xx and { error } and the order stays. An unknown project: 404.
//
//   lib/shot-list.ts (pure, no browser):
//     viewGroups(views) -> { group: "exterior" | "interior" | null; views: V[] }[]
//       The groups the views panel, the Render tiles and Look's switch show: one entry per group that
//       has at least one view, exterior before interior, each group's views in the list's order
//       (the order `views` comes in). Views not sorted yet are the group null. A view left out stays
//       in its group (it is shown as left out, not hidden). Every view is in exactly one group.
//
//   lib/deliver.ts: deliveryRows(groups, views) takes the shot list's views: its rows follow the
//     list's order, show each view's name from the list, and are downloaded under names made from
//     it ("Entrance court", version 2, is "entrance-court-v2.jpg").
//
//   lib/store.ts: reduce(state, { type: "views.updated", views }) puts the new list in the state.
import "./support/route-loader.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "renderism-web-shot-list-"));
process.env.RENDERISM_DATA_DIR = dir;
delete process.env.RENDERISM_STUB_AGENT;
const core = await import("@renderism/core");
// Loaded per test, so that while a module is missing each test fails on its own instead of the file not loading.
const viewRoute = import("../app/api/views/[id]/route.ts" as string) as Promise<{ PATCH?: Handler }>;
viewRoute.catch(() => {});
const orderRoute = import("../app/api/projects/[id]/views/route.ts" as string) as Promise<{ PATCH?: Handler }>;
orderRoute.catch(() => {});
const stateRoute = import("../app/api/projects/[id]/state/route.ts");
stateRoute.catch(() => {});
const shotListModule = import("../lib/shot-list.ts" as string) as Promise<{ viewGroups?: <V extends { group: Group | null }>(views: readonly V[]) => { group: Group | null; views: V[] }[] }>;
shotListModule.catch(() => {});
const deliver = import("../lib/deliver.ts");
deliver.catch(() => {});
const store = import("../lib/store.ts");
store.catch(() => {});
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

type Handler = (request: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
type Group = "exterior" | "interior";
type View = {
  id: string; projectId: string; inputId: string | null; relPath: string; name: string;
  group: Group | null; position: number; included: boolean; createdAt: number;
};
const shot = core as unknown as {
  listViews(projectId: string): View[];
  updateView(viewId: string, patch: { name?: string; group?: Group; included?: boolean }): View;
};

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);

function project(filenames = ["street-side.jpg", "from-above.jpg", "garden-side.jpg"]) {
  const projectId = core.createProject({ title: "Shot list in the app" }).id;
  const inputs = filenames.map((filename) => core.saveInput(projectId, { filename, mime: "image/jpeg", bytes: JPEG, kind: "snapshot", size: { width: 1480, height: 740 } }));
  const views = () => shot.listViews(projectId);
  return { projectId, inputs, views };
}

const HOST = "127.0.0.1:3100";
const json = (method: string, path: string, body: unknown) =>
  new Request(`http://${HOST}${path}`, { method, headers: { "content-type": "application/json", host: HOST }, body: JSON.stringify(body) });

async function patchView(viewId: string, body: unknown): Promise<Response> {
  const { PATCH } = await viewRoute;
  assert.equal(typeof PATCH, "function", "app/api/views/[id]/route.ts exports PATCH");
  return PATCH!(json("PATCH", `/api/views/${viewId}`, body), { params: Promise.resolve({ id: viewId }) });
}

async function patchOrder(projectId: string, body: unknown): Promise<Response> {
  const { PATCH } = await orderRoute;
  assert.equal(typeof PATCH, "function", "app/api/projects/[id]/views/route.ts exports PATCH");
  return PATCH!(json("PATCH", `/api/projects/${projectId}/views`, body), { params: Promise.resolve({ id: projectId }) });
}

async function stateOf(projectId: string): Promise<{ views?: View[] }> {
  const { GET } = await stateRoute;
  const response = await GET(new Request(`http://${HOST}/api/projects/${projectId}/state`, { headers: { host: HOST } }), { params: Promise.resolve({ id: projectId }) });
  assert.equal(response.status, 200, await response.clone().text());
  return (await response.json()) as { views?: View[] };
}

async function assertRefused(response: Response, what: string, status?: number) {
  if (status !== undefined) assert.equal(response.status, status, `${what}: status`);
  else assert.ok(response.status >= 400 && response.status < 500, `${what}: refused with a 4xx status, not ${response.status}`);
  const body = (await response.json()) as { error?: unknown };
  assert.equal(typeof body.error, "string", `${what}: the answer says why`);
  assert.ok(String(body.error).trim().length > 0, `${what}: the answer says why`);
}

// ---------------------------------------------------------------------------------------------
// Criterion: "renaming and reordering survive a reload." The page reads the list from the state;
// a rename and a new order made through the app are stored and read back after a restart.
// ---------------------------------------------------------------------------------------------

test("state: the page is sent the shot list, by name, in the list's order", async () => {
  const { projectId, inputs } = project();
  const state = await stateOf(projectId);
  assert.ok(Array.isArray(state.views), "the state has the views");
  assert.deepEqual(state.views.map((view) => view.name), ["Street side", "From above", "Garden side"]);
  assert.deepEqual(state.views.map((view) => view.relPath), inputs.map((input) => input.relPath));
  assert.ok(state.views.every((view) => view.included === true));
});

test("rename: a view renamed through the app keeps its id, and the page reads the new name after a reload", async () => {
  const { projectId, views } = project();
  const above = views()[1]!;
  const response = await patchView(above.id, { name: "  Bird's-eye from the north " });
  assert.equal(response.status, 200, await response.clone().text());
  const { view } = (await response.json()) as { view: View };
  assert.equal(view.id, above.id);
  assert.equal(view.name, "Bird's-eye from the north");

  core.closeDb();
  const state = await stateOf(projectId);
  assert.deepEqual(state.views?.map((v) => [v.id, v.name]), [
    [views()[0]!.id, "Street side"],
    [above.id, "Bird's-eye from the north"],
    [views()[2]!.id, "Garden side"],
  ]);
});

test("rename: an empty name, a name of 121 characters or an unknown group is refused with 400 and changes nothing; 120 characters are kept", async () => {
  const { views } = project(["street-side.jpg"]);
  const street = views()[0]!;
  for (const [what, body] of [
    ["an empty name", { name: "" }],
    ["a name of spaces", { name: "   " }],
    ["a name of 121 characters", { name: "B".repeat(121) }],
    ["a name that is not text", { name: 42 }],
    ["an unknown group", { group: "garden" }],
    ["included that is not true or false", { included: "no" }],
  ] as const) {
    await assertRefused(await patchView(street.id, body), what, 400);
    assert.deepEqual([views()[0]!.name, views()[0]!.group, views()[0]!.included], ["Street side", null, true], `${what}: nothing changed`);
  }
  const ok = await patchView(street.id, { name: "C".repeat(120) });
  assert.equal(ok.status, 200);
  assert.equal(views()[0]!.name, "C".repeat(120));
});

test("rename: a view that does not exist is refused with a 4xx and a sentence", async () => {
  await assertRefused(await patchView("no-such-view-0000", { name: "Somewhere" }), "an unknown view");
});

test("sort and leave out: a view is sorted and left out through the app, and the page reads both after a reload", async () => {
  const { projectId, views } = project(["street-side.jpg", "living-room.jpg"]);
  const [street, living] = views() as [View, View];
  assert.equal((await patchView(street.id, { group: "exterior" })).status, 200);
  assert.equal((await patchView(living.id, { group: "interior", included: false })).status, 200);
  core.closeDb();
  const state = await stateOf(projectId);
  assert.deepEqual(state.views?.map((v) => [v.name, v.group, v.included]), [["Street side", "exterior", true], ["Living room", "interior", false]]);
});

test("reorder: the order given through the app is stored, returned, and read by the page after a reload", async () => {
  const { projectId, views } = project();
  const [street, above, garden] = views().map((view) => view.id) as [string, string, string];
  const response = await patchOrder(projectId, { order: [garden, street, above] });
  assert.equal(response.status, 200, await response.clone().text());
  assert.deepEqual(((await response.json()) as { views: View[] }).views.map((view) => view.id), [garden, street, above]);
  core.closeDb();
  assert.deepEqual((await stateOf(projectId)).views?.map((view) => view.name), ["Garden side", "Street side", "From above"]);
});

test("reorder: an order that misses, repeats or invents a view, or is not a list, is refused with a 4xx and the order stays", async () => {
  const { projectId, views } = project();
  const [street, above, garden] = views().map((view) => view.id) as [string, string, string];
  for (const [what, body] of [
    ["a view missing", { order: [street, above] }],
    ["a view twice", { order: [street, above, garden, garden] }],
    ["an unknown view", { order: [street, above, "no-such-view-0000"] }],
    ["no order", {}],
    ["an order that is not a list", { order: street }],
  ] as const) {
    await assertRefused(await patchOrder(projectId, body), what);
    assert.deepEqual(views().map((view) => view.id), [street, above, garden], `${what}: the order is unchanged`);
  }
});

test("reorder: a project that does not exist answers 404", async () => {
  await assertRefused(await patchOrder("no-such-project-00", { order: [] }), "an unknown project", 404);
});

// ---------------------------------------------------------------------------------------------
// Criterion: "A project with only interior views shows one group and no empty exterior section,
// and the other way round." The groups shown are decided by viewGroups (the look of the headings
// is reviewed in the app).
// ---------------------------------------------------------------------------------------------

type Item = { id: string; group: Group | null; included: boolean };
const item = (id: string, group: Group | null, included = true): Item => ({ id, group, included });

async function viewGroups(views: Item[]) {
  const { viewGroups: fn } = await shotListModule;
  assert.equal(typeof fn, "function", "lib/shot-list.ts exports viewGroups");
  return fn!(views).map((entry) => ({ group: entry.group, ids: entry.views.map((view) => view.id) }));
}

test("groups: a project with only interior views has one group, interior, and no exterior group", async () => {
  assert.deepEqual(await viewGroups([item("k", "interior"), item("l", "interior")]), [{ group: "interior", ids: ["k", "l"] }]);
});

test("groups: a project with only exterior views has one group, exterior, and no interior group", async () => {
  assert.deepEqual(await viewGroups([item("s", "exterior"), item("a", "exterior")]), [{ group: "exterior", ids: ["s", "a"] }]);
});

test("groups: with both, exterior comes before interior, and each group keeps the list's order however the two are interleaved", async () => {
  const groups = await viewGroups([item("k", "interior"), item("s", "exterior"), item("l", "interior"), item("a", "exterior")]);
  assert.deepEqual(groups, [{ group: "exterior", ids: ["s", "a"] }, { group: "interior", ids: ["k", "l"] }]);
});

test("groups: views not sorted yet are one plain group, as before the shot list", async () => {
  assert.deepEqual(await viewGroups([item("s", null), item("a", null)]), [{ group: null, ids: ["s", "a"] }]);
});

test("groups: with sorted and unsorted views, every view is in exactly one group, in the list's order, and no group is empty", async () => {
  const views = [item("u1", null), item("s", "exterior"), item("k", "interior"), item("u2", null)];
  const groups = await viewGroups(views);
  assert.ok(groups.every((entry) => entry.ids.length > 0), "no empty group");
  assert.deepEqual(groups.flatMap((entry) => entry.ids).sort(), ["k", "s", "u1", "u2"]);
  assert.deepEqual(groups.find((entry) => entry.group === null)?.ids, ["u1", "u2"]);
  const groupKeys = groups.map((entry) => entry.group);
  assert.ok(groupKeys.indexOf("exterior") < groupKeys.indexOf("interior"));
});

test("groups: a view left out stays in its group, in its place", async () => {
  assert.deepEqual(await viewGroups([item("s", "exterior"), item("a", "exterior", false), item("g", "exterior")]), [{ group: "exterior", ids: ["s", "a", "g"] }]);
});

test("groups: no views, no groups", async () => {
  assert.deepEqual(await viewGroups([]), []);
});

// ---------------------------------------------------------------------------------------------
// Criterion: "The gallery and the download file names follow the list." Deliver's rows and the
// names they are downloaded under come from the list.
// ---------------------------------------------------------------------------------------------

let renderCount = 0;
function renderOf(projectId: string, view: View, createdAt: number, final = false) {
  renderCount += 1;
  const name = `renders/${renderCount.toString(16).padStart(8, "0")}`;
  return {
    id: `render-${renderCount}`, projectId, kind: "render", relPath: `${name}.png`, label: "label the agent gave", jobId: null, createdAt,
    meta: { source: view.relPath, final, web: `${name}.web.jpg` },
  };
}

test("deliver: the rows follow the list's order, not the order the views were rendered in, and show the names from the list", async () => {
  const { projectId, views } = project();
  const [street, above, garden] = views() as [View, View, View];
  shot.updateView(above.id, { name: "Entrance court" });
  // Rendered: garden first, then street (twice), then above.
  const gardenRender = renderOf(projectId, garden, 1000);
  const streetRenders = [renderOf(projectId, street, 2000), renderOf(projectId, street, 3000, true)];
  const aboveRender = renderOf(projectId, above, 4000);
  const groups = [
    { source: garden.relPath, title: "label the agent gave", versions: [gardenRender], chosen: gardenRender },
    { source: street.relPath, title: "label the agent gave", versions: streetRenders, chosen: streetRenders[1]! },
    { source: above.relPath, title: "label the agent gave", versions: [aboveRender], chosen: aboveRender },
  ];
  const { deliveryRows } = await deliver;
  const rows = deliveryRows(groups as never, views() as never);
  assert.deepEqual(rows.map((row) => row.title), ["Street side", "Entrance court", "Garden side"]);
  assert.deepEqual(rows.map((row) => row.name), ["street-side-v2.jpg", "entrance-court-v1.jpg", "garden-side-v1.jpg"]);
});

test("deliver: after the list is reordered and a view renamed, the rows and their download names follow", async () => {
  const { projectId, views } = project(["street-side.jpg", "from-above.jpg"]);
  const [street, above] = views() as [View, View];
  const streetRender = renderOf(projectId, street, 1000);
  const aboveRender = renderOf(projectId, above, 2000);
  const groups = [
    { source: street.relPath, title: "street-side", versions: [streetRender], chosen: streetRender },
    { source: above.relPath, title: "from-above", versions: [aboveRender], chosen: aboveRender },
  ];
  (core as unknown as { reorderViews(projectId: string, ids: string[]): View[] }).reorderViews(projectId, [above.id, street.id]);
  shot.updateView(street.id, { name: "Haus Süd, Abend" });
  const { deliveryRows } = await deliver;
  const rows = deliveryRows(groups as never, views() as never);
  assert.deepEqual(rows.map((row) => row.title), ["From above", "Haus Süd, Abend"]);
  assert.deepEqual(rows.map((row) => row.name), ["from-above-v1.jpg", "haus-sud-abend-v1.jpg"]);
});

// ---------------------------------------------------------------------------------------------
// Open pages follow changes made elsewhere (by the agent, or in another tab).
// ---------------------------------------------------------------------------------------------

test("store: a views.updated event puts the new list in the page's state and leaves the rest as it was", async () => {
  const { reduce } = await store;
  const { projectId, views } = project(["street-side.jpg", "from-above.jpg"]);
  const before = { ...(await stateOf(projectId)), streaming: {}, connected: true } as unknown as Parameters<typeof reduce>[0];
  const next = [...views()].reverse().map((view, position) => ({ ...view, position, name: `${view.name} (moved)` }));
  const after = reduce(before, { type: "views.updated", views: next } as unknown as Parameters<typeof reduce>[1]) as unknown as { views: View[]; inputs: unknown; artifacts: unknown };
  assert.equal(after.views, next, "the list from the event is the page's list");
  const old = before as unknown as { inputs: unknown; artifacts: unknown };
  assert.equal(after.inputs, old.inputs);
  assert.equal(after.artifacts, old.artifacts);
});

// ---------------------------------------------------------------------------------------------
// Added after GREEN. Moving a view in the views panel (lib/shot-list.ts, as implemented):
//
//   movedOrder(views, viewId, step: -1 | 1): string[] | null
//     The whole list's new order (view ids) after moving one view a place up (-1) or down (+1)
//     among the views of its own group, as the groups are shown (viewGroups). Null when it cannot
//     move that way: first or last of its group, or an unknown view.
//
//   orderedUploads(inputs, views): InputFile[]
//     The views of the design as files, in the shot list's order (what Model, Look and Render show
//     them in); a view of the design not in the list yet comes last; other files are not views.
// ---------------------------------------------------------------------------------------------

type ShotListHelpers = {
  movedOrder?: (views: readonly Item[], viewId: string, step: -1 | 1) => string[] | null;
  orderedUploads?: (inputs: readonly unknown[], views: readonly unknown[]) => { id: string }[];
};
const helpers = async () => (await shotListModule) as unknown as ShotListHelpers;

test("move: a view moves one place within its group, and the rest of the list keeps its order", async () => {
  const { movedOrder } = await helpers();
  assert.equal(typeof movedOrder, "function", "lib/shot-list.ts exports movedOrder");
  const views = [item("s", "exterior"), item("a", "exterior"), item("g", "exterior"), item("k", "interior"), item("l", "interior")];
  assert.deepEqual(movedOrder!(views, "a", -1), ["a", "s", "g", "k", "l"]);
  assert.deepEqual(movedOrder!(views, "a", 1), ["s", "g", "a", "k", "l"]);
  assert.deepEqual(movedOrder!(views, "k", 1), ["s", "a", "g", "l", "k"]);
});

test("move: a view does not move past the first or last view of its group, into another group, or when it is unknown", async () => {
  const { movedOrder } = await helpers();
  const views = [item("k", "interior"), item("s", "exterior"), item("l", "interior"), item("a", "exterior")];
  assert.equal(movedOrder!(views, "s", -1), null, "first of all");
  assert.equal(movedOrder!(views, "a", 1), null, "last of exterior, next to interior");
  assert.equal(movedOrder!(views, "k", -1), null, "first of interior, next to exterior");
  assert.equal(movedOrder!(views, "l", 1), null, "last of all");
  assert.equal(movedOrder!(views, "nowhere", 1), null, "unknown view");
});

test("move: with interleaved groups, moving within a group gives the whole list in the order the groups are shown", async () => {
  const { movedOrder } = await helpers();
  const views = [item("k", "interior"), item("s", "exterior"), item("l", "interior"), item("a", "exterior")];
  assert.deepEqual(movedOrder!(views, "a", -1), ["a", "s", "k", "l"]);
  assert.deepEqual(movedOrder!(views, "l", -1), ["s", "a", "l", "k"]);
});

test("move: a view left out moves like any other", async () => {
  const { movedOrder } = await helpers();
  assert.deepEqual(movedOrder!([item("s", null), item("a", null, false)], "a", -1), ["a", "s"]);
});

test("uploads in list order: the views of the design follow the shot list, a view not listed yet comes last, and other files are left out", async () => {
  const { orderedUploads } = await helpers();
  assert.equal(typeof orderedUploads, "function", "lib/shot-list.ts exports orderedUploads");
  const projectId = core.createProject({ title: "Uploads in list order" }).id;
  const add = (filename: string, kind: "snapshot" | "reference") => core.saveInput(projectId, { filename, mime: "image/jpeg", bytes: JPEG, kind, size: { width: 1480, height: 740 } });
  const street = add("street-side.jpg", "snapshot");
  const mood = add("mood.jpg", "reference");
  const above = add("from-above.jpg", "snapshot");
  const garden = add("garden-side.jpg", "snapshot");
  const list = shot.listViews(projectId);
  const byInput = (id: string) => list.find((view) => view.inputId === id)!;
  (core as unknown as { reorderViews(projectId: string, ids: string[]): View[] }).reorderViews(projectId, [byInput(garden.id).id, byInput(street.id).id, byInput(above.id).id]);
  const ordered = shot.listViews(projectId);
  const inputs = core.listInputs(projectId);
  assert.deepEqual(orderedUploads!(inputs, ordered).map((input) => input.id), [garden.id, street.id, above.id]);
  // A view uploaded a moment ago, whose place in the list the page has not been told yet.
  const withoutGarden = ordered.filter((view) => view.inputId !== garden.id);
  assert.deepEqual(orderedUploads!(inputs, withoutGarden).map((input) => input.id), [street.id, above.id, garden.id]);
  assert.ok(!orderedUploads!(inputs, ordered).some((input) => input.id === mood.id), "a style reference is not a view");
});

// ---------------------------------------------------------------------------------------------
// The owner's decision on issue #39 (after GREEN): in Look, when the project has both outside and
// inside views and some views are not sorted yet, the user is asked to mark them Outside or Inside
// before a group's renders can be started.
//
//   groupRun(views, group: "exterior" | "interior" | null): { views: V[]; unsorted: V[] }   (lib/shot-list.ts)
//
//     `group` is the group chosen with Look's switch, or null when there is no switch (the project
//     does not have both outside and inside views).
//     unsorted  the views the user must mark first: when the project has both exterior and interior
//               views, every view whose group is null, in the list's order; otherwise none. A group's
//               renders can be started only when this is empty.
//     views     what the run covers, in the list's order: with a group, its views that are included;
//               without one, every included view (sorted or not). Views left out are never in it.
// ---------------------------------------------------------------------------------------------

type GroupRun = (views: readonly Item[], group: Group | null) => { views: Item[]; unsorted: Item[] };
async function groupRun(views: Item[], group: Group | null) {
  const { groupRun: fn } = (await shotListModule) as unknown as { groupRun?: GroupRun };
  assert.equal(typeof fn, "function", "lib/shot-list.ts exports groupRun");
  const run = fn!(views, group);
  return { views: run.views.map((view) => view.id), unsorted: run.unsorted.map((view) => view.id) };
}

test("group run: with outside and inside views and some not sorted yet, those views must be marked first, for either group", async () => {
  const views = [item("s", "exterior"), item("u1", null), item("k", "interior"), item("u2", null)];
  assert.deepEqual((await groupRun(views, "exterior")).unsorted, ["u1", "u2"]);
  assert.deepEqual((await groupRun(views, "interior")).unsorted, ["u1", "u2"]);
});

test("group run: once every view is sorted, nothing is asked and a group's run covers its included views only, in the list's order", async () => {
  const views = [item("k", "interior"), item("s", "exterior"), item("a", "exterior", false), item("g", "exterior"), item("l", "interior")];
  assert.deepEqual(await groupRun(views, "exterior"), { views: ["s", "g"], unsorted: [] });
  assert.deepEqual(await groupRun(views, "interior"), { views: ["k", "l"], unsorted: [] });
});

test("group run: with only outside views and some not sorted, nothing is asked and the run covers every included view", async () => {
  const views = [item("s", "exterior"), item("u", null), item("a", "exterior", false)];
  assert.deepEqual(await groupRun(views, null), { views: ["s", "u"], unsorted: [] });
});

test("group run: with only inside views and some not sorted, nothing is asked and the run covers every included view", async () => {
  const views = [item("u", null), item("k", "interior")];
  assert.deepEqual(await groupRun(views, null), { views: ["u", "k"], unsorted: [] });
});

test("group run: with no view sorted, nothing is asked and the run covers every included view", async () => {
  const views = [item("u1", null), item("u2", null, false), item("u3", null)];
  assert.deepEqual(await groupRun(views, null), { views: ["u1", "u3"], unsorted: [] });
});

// ---------------------------------------------------------------------------------------------
// The owner's decision on issue #39 (after the review): views left out do not count when deciding
// whether a project has both outside and inside views. They decide neither whether Look shows its
// Outside/Inside switch nor whether it asks for unsorted views to be marked, and a view left out
// that is not sorted never holds up the start.
//
//   hasBothGroups(views: { group, included }[]): boolean   (lib/shot-list.ts)
//     true only when at least one included view is exterior and at least one included view is interior.
//   groupRun(views, group)   as above; `unsorted` holds only included views, and is empty unless the
//     included views are both outside and inside.
// ---------------------------------------------------------------------------------------------

type HasBothGroups = (views: readonly Item[]) => boolean;
async function hasBothGroups(views: Item[]) {
  const { hasBothGroups: fn } = (await shotListModule) as unknown as { hasBothGroups?: HasBothGroups };
  assert.equal(typeof fn, "function", "lib/shot-list.ts exports hasBothGroups");
  return fn!(views);
}

test("both groups: included outside and inside views make a project with both, as before (regression guard)", async () => {
  assert.equal(await hasBothGroups([item("s", "exterior"), item("u", null), item("k", "interior")]), true);
  assert.equal(await hasBothGroups([item("s", "exterior"), item("a", "exterior", false), item("k", "interior")]), true);
});

test("both groups: one left-out inside view in an otherwise outside project does not make it both, so Look shows no switch", async () => {
  assert.equal(await hasBothGroups([item("s", "exterior"), item("k", "interior", false), item("g", "exterior")]), false);
});

test("both groups: left-out outside views in an otherwise inside project do not make it both", async () => {
  assert.equal(await hasBothGroups([item("a", "exterior", false), item("k", "interior"), item("b", "exterior", false)]), false);
});

test("both groups: when every view of both groups is left out, the project is not both", async () => {
  assert.equal(await hasBothGroups([item("s", "exterior", false), item("k", "interior", false), item("u", null)]), false);
});

test("group run: one left-out inside view in an otherwise outside project asks nothing of the unsorted views, and the run covers every included view", async () => {
  const views = [item("s", "exterior"), item("u", null), item("k", "interior", false), item("g", "exterior")];
  assert.deepEqual(await groupRun(views, null), { views: ["s", "u", "g"], unsorted: [] });
});

test("group run: with outside and inside views, an unsorted view that is left out is not asked for and never holds up the start", async () => {
  const views = [item("s", "exterior"), item("u1", null), item("k", "interior"), item("u2", null, false)];
  assert.deepEqual((await groupRun(views, "exterior")).unsorted, ["u1"]);
  assert.deepEqual((await groupRun(views, "interior")).unsorted, ["u1"]);
  const sortedButOne = [item("s", "exterior"), item("k", "interior"), item("u2", null, false)];
  assert.deepEqual(await groupRun(sortedButOne, "exterior"), { views: ["s"], unsorted: [] });
  assert.deepEqual(await groupRun(sortedButOne, "interior"), { views: ["k"], unsorted: [] });
});
