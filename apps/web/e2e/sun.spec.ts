// Issue #115 (W25 · Sun control for uploaded images), the flow in the browser. The logic is unit-tested
// (test/sun-route.test.ts, packages/*/test/sun.test.ts); how the control looks and reads is reviewed in the app.
//
// What these tests find in Render: a region "Sun" with the sliders "Direction" and "Height" (arrow keys
// move them), the choices "Clear", "Soft" and "Overcast", the note on approximate shadows, a choice (a
// combobox) "Views to render" with "All views" and each included view by its name, and a button
// "Render ..." that states the price. What is changed is saved by itself.
import type { APIRequestContext, Page } from "@playwright/test";
import { estimateFrom } from "@renderism/core/estimates";
import { HIGHEST_SUN, SUN_STEP } from "../lib/sun.ts";
import { expect, seedProject, test, waitForRenders } from "./support/harness.ts";

type Sun = { direction: number; height: number; light: string; by?: string };
type State = {
  project: { sun: Sun | null }; views: { name: string; relPath: string }[]; jobs: { id: string }[]; messages: unknown[]; cost: { spentUsd: number };
  artifacts: { id: string; kind: string; meta: { source: string; sun?: Sun } }[]; requestHistory: Parameters<typeof estimateFrom>[0];
};
const stateOf = async (request: APIRequestContext, id: string) => (await (await request.get(`/api/projects/${id}/state`)).json()) as State;
const region = (page: Page) => page.getByRole("main").getByRole("region", { name: /^sun\b/i });
const startButton = (page: Page) => region(page).getByRole("button", { name: /^render\b.*\$/i });
/** Both ends of the price of so many views, as the button writes them. */
const priceOf = ({ requestHistory }: State, views: number) => {
  const one = estimateFrom(requestHistory, 1);
  return [one.lowUsd, one.highUsd].map((usd) => `$${(usd * views).toFixed(2)}`);
};
async function openSun(page: Page, url: string) {
  await page.goto(`${url}?phase=render`);
  await expect(region(page)).toBeVisible();
}

test("sun: set it, see the note and the price, start, and get one new version of every view while the older ones stay", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Sun for all views", views: ["street-side.jpg", "from-above.jpg"], renders: true });
  const before = await stateOf(request, project.id);
  await openSun(page, project.url);
  const sun = async () => (await stateOf(request, project.id)).project.sun;

  // On a cold dev server a key can be pressed before the page answers: press until it is stored.
  await expect(async () => {
    await region(page).getByRole("slider", { name: /direction/i }).press("ArrowRight");
    expect((await sun())?.by).toBe("user");
  }).toPass({ timeout: 60_000 });
  const first = (await sun())!;
  await region(page).getByRole("slider", { name: /height/i }).press("ArrowUp");
  await expect.poll(async () => (await sun())?.height).toBeGreaterThan(first.height);
  for (const light of ["Overcast", "Soft"]) {
    await region(page).getByRole("button", { name: light }).or(region(page).getByRole("radio", { name: light })).first().click();
    await expect.poll(async () => (await sun())?.light).toBe(light.toLowerCase());
  }
  const moved = await stateOf(request, project.id);
  expect([moved.jobs.length, moved.messages.length, moved.cost.spentUsd], "moving the control renders nothing").toEqual([before.jobs.length, before.messages.length, before.cost.spentUsd]);

  await expect(region(page).getByText(/approximate/i).first()).toBeVisible();
  for (const price of priceOf(moved, 2)) await expect(startButton(page)).toContainText(price);
  await startButton(page).click();
  await waitForRenders(request, project.id, 4);

  const after = await stateOf(request, project.id);
  const renders = after.artifacts.filter((artifact) => artifact.kind === "render");
  const older = before.artifacts.filter((artifact) => artifact.kind === "render").map((artifact) => artifact.id);
  expect(older.filter((id) => !renders.some((render) => render.id === id)), "the older versions are still there").toEqual([]);
  const added = renders.filter((render) => !older.includes(render.id));
  expect(added.map((render) => render.meta.source).sort()).toEqual(after.views.map((view) => view.relPath).sort());
  for (const render of added) expect(render.meta.sun).toMatchObject({ direction: after.project.sun!.direction, height: after.project.sun!.height, light: "soft" });
});

test("sun: for one view the price is that of one view, and only that view gets a new version", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Sun for one view", views: ["street-side.jpg", "from-above.jpg"], renders: true });
  const put = await request.put(`/api/projects/${project.id}/sun`, { data: { direction: 120, height: 30, light: "clear" } });
  expect(put.status(), "the sun is set").toBe(200);
  await openSun(page, project.url);
  const state = await stateOf(request, project.id);
  const above = state.views.find((view) => /from above/i.test(view.name))!;

  for (const price of priceOf(state, 2)) await expect(startButton(page)).toContainText(price);
  // Chosen again until the page answers, as on a cold dev server.
  await expect(async () => {
    await region(page).getByRole("combobox", { name: /views to render/i }).selectOption({ label: above.name });
    for (const price of priceOf(state, 1)) await expect(startButton(page)).toContainText(price, { timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
  await startButton(page).click();
  await waitForRenders(request, project.id, 3);
  const renders = (await stateOf(request, project.id)).artifacts.filter((artifact) => artifact.kind === "render");
  expect(renders.filter((render) => render.meta.source === above.relPath)).toHaveLength(2);
  expect(renders).toHaveLength(3);
});

test("sun: the keys stop at both ends of the height", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Height of the sun", views: ["street-side.jpg"], renders: true });
  const put = await request.put(`/api/projects/${project.id}/sun`, { data: { direction: 120, height: 30, light: "clear" } });
  expect(put.status(), "the sun is set").toBe(200);
  await openSun(page, project.url);
  const height = region(page).getByRole("slider", { name: /height/i });
  const stored = async () => (await stateOf(request, project.id)).project.sun?.height;
  // On a cold dev server a key can be pressed before the page answers: press until it is stored.
  await expect(async () => {
    await height.press("End");
    await expect.poll(stored, { timeout: 2_000 }).toBe(HIGHEST_SUN);
  }).toPass({ timeout: 60_000 });
  // One step beyond the end and one back: a step that was counted beyond the end would leave it there.
  for (const [end, beyond, back, expected] of [["End", "ArrowUp", "ArrowDown", HIGHEST_SUN - SUN_STEP], ["Home", "ArrowDown", "ArrowUp", SUN_STEP]] as const) {
    for (const key of [end, beyond, back]) await height.press(key);
    await expect.poll(stored).toBe(expected);
  }
});
