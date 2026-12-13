// Issue #39 (W1 · Shot list): the flows only a browser can show. What is stored, refused and
// grouped is tested without a browser (test/shot-list.test.ts, packages/*/test/shot-list*.test.ts);
// how the list looks (headings, the mark of a view left out, the controls' look) is reviewed in the app.
//
// How these tests find things, as a user does:
// - the views panel is a region (or complementary) whose name starts with "Views" (as in shell.spec.ts);
// - each view is a list item of the panel that shows the view's name;
// - in a view's list item (shown on hover or focus, if not always): a button whose name contains
//   "Rename", which gives a text box for the name, saved with Enter; a button whose name contains
//   "Move" and "down" (or "later") that moves the view one place down the list; and a button whose
//   name contains "Leave out" (or "Exclude") that leaves the view out of the renders.
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { expect, sampleViewPath, seedProject, test, waitForRenders } from "./support/harness.ts";

type View = { id: string; name: string; relPath: string; included: boolean };
type State = { views?: View[]; inputs: { id: string; filename: string; relPath: string }[]; artifacts: { kind: string; meta: { source?: string } }[] };

const viewsPanel = (page: Page) => page.getByRole("region", { name: /^Views/ }).or(page.getByRole("complementary", { name: /^Views/ }));
const row = (page: Page, name: string) => viewsPanel(page).getByRole("listitem").filter({ hasText: name });
const stateOf = async (request: APIRequestContext, projectId: string) => (await (await request.get(`/api/projects/${projectId}/state`)).json()) as State;
const viewNames = async (request: APIRequestContext, projectId: string) => ((await stateOf(request, projectId)).views ?? []).map((view) => view.name);

/** The names in the panel, in the order the panel lists them. */
async function panelOrder(page: Page, names: string[]): Promise<string[]> {
  const items = await viewsPanel(page).getByRole("listitem").allTextContents();
  return items.map((text) => names.find((name) => text.includes(name))).filter((name): name is string => name !== undefined);
}

/** A control of a view's list item, revealed as a user would reveal it. */
async function control(item: Locator, name: RegExp): Promise<Locator> {
  await item.hover();
  const button = item.getByRole("button", { name });
  await expect(button, `the view has a control named ${name}`).toHaveCount(1);
  return button;
}

test("shot list: the seeded sample building lists its two views by name in the user's order; a rename and a move made in the views panel are stored and survive a reload", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Shot list", views: ["street-side.jpg", "from-above.jpg"] });
  await page.goto(project.url);
  const names = ["Street side", "From above", "Entrance court"];
  await expect(row(page, "Street side")).toBeVisible();
  await expect(row(page, "From above")).toBeVisible();
  expect(await panelOrder(page, names), "the views by name, in the order they were added").toEqual(["Street side", "From above"]);

  await (await control(row(page, "Street side"), /rename/i)).click();
  const box = viewsPanel(page).getByRole("textbox");
  await expect(box).toBeVisible();
  await box.fill("Entrance court");
  await box.press("Enter");
  await expect(row(page, "Entrance court")).toBeVisible();
  await expect.poll(() => viewNames(request, project.id), { message: "the new name is stored" }).toEqual(["Entrance court", "From above"]);

  await (await control(row(page, "Entrance court"), /move.*\b(down|later)\b/i)).click();
  await expect.poll(() => panelOrder(page, names), { message: "the panel shows the new order" }).toEqual(["From above", "Entrance court"]);
  await expect.poll(() => viewNames(request, project.id), { message: "the new order is stored" }).toEqual(["From above", "Entrance court"]);

  await page.reload();
  await expect(row(page, "Entrance court")).toBeVisible();
  expect(await panelOrder(page, names), "after a reload the panel keeps the name and the order").toEqual(["From above", "Entrance court"]);
  await expect(row(page, "Street side"), "the old name is gone").toHaveCount(0);
});

test("shot list: a view left out in the views panel is not rendered when the renders are started, and is still listed, left out, after a reload", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Leave a view out", views: ["street-side.jpg", "from-above.jpg"] });
  await page.goto(`${project.url}?phase=look`);
  await expect(row(page, "From above")).toBeVisible();

  await (await control(row(page, "From above"), /leave.*out|exclude/i)).click();
  await expect
    .poll(async () => (await stateOf(request, project.id)).views?.find((view) => view.name === "From above")?.included, { message: "the view is stored as left out" })
    .toBe(false);

  // The run has started once the page's request to the assistant is answered; only then can the
  // project's state say whether it is still running.
  const started = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === `/api/projects/${project.id}/chat`);
  await page.getByRole("main").getByRole("button", { name: /create renders/i }).click();
  expect((await started).status(), "the run is started").toBe(202);
  await waitForRenders(request, project.id, 1);
  const state = await stateOf(request, project.id);
  const street = state.views?.find((view) => view.name === "Street side");
  const above = state.views?.find((view) => view.name === "From above");
  expect(street && above, "both views are still in the list").toBeTruthy();
  const sources = state.artifacts.filter((artifact) => artifact.kind === "render").map((artifact) => artifact.meta.source);
  expect(sources, "only the included view was rendered").toEqual([street!.relPath]);

  await page.reload();
  await expect(row(page, "From above"), "the view left out is still listed").toBeVisible();
  expect((await stateOf(request, project.id)).views?.find((view) => view.name === "From above")?.included, "and still left out").toBe(false);
});

// The owner's decision (after GREEN): with outside and inside views and some not sorted yet, Look
// asks for them to be marked Outside or Inside before a group's renders can be started. How Look
// asks is reviewed in the app; this test checks only that the start is not available until then.
// The views are sorted through the app's own route (PATCH /api/views/<id>), as the panel does.
test("shot list: with outside and inside views, Look's renders cannot be started while a view is not sorted, and can once it is", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Sort before starting", views: ["street-side.jpg", "from-above.jpg"] });
  const upload = await request.post(`/api/projects/${project.id}/inputs`, {
    multipart: { file: { name: "garden-side.jpg", mimeType: "image/jpeg", buffer: readFileSync(sampleViewPath("street-side.jpg")) }, kind: "snapshot" },
  });
  expect(upload.status(), await upload.text()).toBe(201);
  const views = (await stateOf(request, project.id)).views ?? [];
  const byName = (name: string) => {
    const view = views.find((candidate) => candidate.name === name);
    expect(view, `${name} is in the list`).toBeTruthy();
    return view!;
  };
  const sort = async (name: string, group: "exterior" | "interior") => {
    const response = await request.patch(`/api/views/${byName(name).id}`, { data: { group } });
    expect(response.status(), await response.text()).toBe(200);
  };
  await sort("Street side", "exterior");
  await sort("From above", "interior");

  await page.goto(`${project.url}?phase=look`);
  await expect(row(page, "Garden side")).toBeVisible();
  const start = page.getByRole("main").getByRole("button", { name: /create renders/i, disabled: false });
  await expect(start, "no group's renders can be started while Garden side is not sorted").toHaveCount(0);

  await sort("Garden side", "exterior");
  await expect(start, "once every view is sorted, the renders can be started").toBeVisible();
});

// Criterion: "The gallery and the download file names follow the list." The interface review found
// the tiles of Render (all views) and Model still showing the file name after a rename. A view's name
// is the user's data, so this checks it is there, not how it looks. The contact sheet in Model and
// the grid in Render are each the canvas's list named with "Views" (as in model.spec.ts and
// render-grid.spec.ts); each view is one of its list items.
test("shot list: after a rename, the view's tile in Render and in Model carries the new name, not the file name, also after a reload", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Tiles follow a rename", views: ["street-side.jpg", "from-above.jpg"], renders: true });
  const street = ((await stateOf(request, project.id)).views ?? []).find((view) => view.name === "Street side");
  expect(street, "Street side is in the list").toBeTruthy();
  const renamed = await request.patch(`/api/views/${street!.id}`, { data: { name: "Entrance court" } });
  expect(renamed.status(), await renamed.text()).toBe(200);

  const tilesIn = (phase: string) => page.getByRole("main").getByRole("list", { name: /\bviews\b/i }).getByRole("listitem");
  for (const phase of ["render", "model"]) {
    await page.goto(`${project.url}?phase=${phase}`);
    for (const pass of ["opened", "reloaded"]) {
      if (pass === "reloaded") await page.reload();
      await expect(tilesIn(phase).filter({ hasText: "Entrance court" }), `${phase}, ${pass}: the tile carries the view's new name`).toHaveCount(1);
      await expect(tilesIn(phase).filter({ hasText: /street-side/i }), `${phase}, ${pass}: no tile carries the file name instead`).toHaveCount(0);
      await expect(tilesIn(phase).filter({ hasText: /from.above/i }), `${phase}, ${pass}: the other view is still there`).toHaveCount(1);
    }
  }
});

// Added after GREEN: two quick moves are two moves. The second click, made before the first has come
// back from the server, must move the view one more place, not repeat the first move.
test("shot list: two quick clicks on a view's move down move it two places, and that order is stored", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Two quick moves", views: ["street-side.jpg", "from-above.jpg"] });
  const upload = await request.post(`/api/projects/${project.id}/inputs`, {
    multipart: { file: { name: "garden-side.jpg", mimeType: "image/jpeg", buffer: readFileSync(sampleViewPath("street-side.jpg")) }, kind: "snapshot" },
  });
  expect(upload.status(), await upload.text()).toBe(201);
  await page.goto(project.url);
  const names = ["Street side", "From above", "Garden side"];
  await expect.poll(() => panelOrder(page, names)).toEqual(names);

  const move = await control(row(page, "Street side"), /move.*\b(down|later)\b/i);
  await move.click();
  await move.click();
  await expect.poll(() => viewNames(request, project.id), { message: "the stored order" }).toEqual(["From above", "Garden side", "Street side"]);
  await expect.poll(() => panelOrder(page, names), { message: "the panel's order" }).toEqual(["From above", "Garden side", "Street side"]);
});
