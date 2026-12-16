// Issue #115 (W25 · Sun control for uploaded images), the flow in the browser. The logic is unit-tested
// (test/sun-route.test.ts, packages/*/test/sun.test.ts); how the control looks and reads is reviewed in the app.
//
// What these tests find in Render: a region "Sun" with the sun the assistant read from the views and its
// explanation, the choices "Clear", "Soft" and "Overcast", the note on approximate shadows, a choice (a
// combobox) "Views to render" with "All views" and each included view by its name, and a button
// "Render ..." that states the price. The light that is chosen is saved by itself. In One view, the
// version shown says which sun and light it was made with.
import type { APIRequestContext, Page } from "@playwright/test";
import * as estimates from "@renderism/core/estimates";
import { expect, seedProject, startTurn, test, waitForRenders } from "./support/harness.ts";

const { estimateFrom } = estimates;
// Read when it is needed, so that the other tests load while it is missing.
const limitOf = (history: Parameters<typeof estimateFrom>[0], views: number) => (estimates as unknown as { findSidesLimit: (history: object, views: number) => number }).findSidesLimit(history, views);

type Sun = { direction: number; height: number; light: string; why: string; lightBy: string };
type State = {
  project: { sun: Sun | null }; views: { id: string; name: string; relPath: string }[]; jobs: { id: string }[]; messages: unknown[]; cost: { spentUsd: number };
  artifacts: { id: string; kind: string; meta: { source: string; sun?: Sun & { name: string } } }[]; requestHistory: Parameters<typeof estimateFrom>[0];
};
const stateOf = async (request: APIRequestContext, id: string) => (await (await request.get(`/api/projects/${id}/state`)).json()) as State;
const region = (page: Page) => page.getByRole("main").getByRole("region", { name: /^sun\b/i });
const startButton = (page: Page) => region(page).getByRole("button", { name: /^render\b.*\$/i });
/** Both ends of the price of so many views, as the button writes them. */
const priceOf = ({ requestHistory }: State, views: number) => {
  const one = estimateFrom(requestHistory, 1);
  return [one.lowUsd, one.highUsd].map((usd) => `$${(usd * views).toFixed(2)}`);
};
/** Choose a light that is not the one set, again until the page answers, as on a cold dev server. Returns it as it is stored. */
async function chooseAnotherLight(page: Page, request: APIRequestContext, id: string) {
  const name = (await stateOf(request, id)).project.sun?.light === "overcast" ? "Soft" : "Overcast";
  const choice = region(page).getByRole("button", { name }).or(region(page).getByRole("radio", { name })).first();
  await expect(async () => {
    await choice.click({ timeout: 2_000 });
    await expect.poll(async () => (await stateOf(request, id)).project.sun?.light, { timeout: 2_000 }).toBe(name.toLowerCase());
  }).toPass({ timeout: 60_000 });
  return name.toLowerCase();
}
async function openSun(page: Page, url: string) {
  const live = page.waitForRequest((asked) => /\/api\/projects\/[^/]+\/events$/.test(new URL(asked.url()).pathname));
  live.catch(() => {});
  await page.goto(`${url}?phase=render`);
  await live; // the page is live: a click before that does nothing
  await expect(region(page)).toBeVisible();
}

test("sun: see the assistant's sun and why, choose another light, see the note and the price, start, and get one new version of every view while the older ones stay and say which light they had", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Light for all views", views: ["street-side.jpg", "from-above.jpg"], renders: true });
  const before = await stateOf(request, project.id);
  await openSun(page, project.url);
  await expect(region(page).getByText(before.project.sun!.why)).toBeVisible();

  const light = await chooseAnotherLight(page, request, project.id);
  const chosen = await stateOf(request, project.id);
  expect(chosen.project.sun).toEqual({ ...before.project.sun, light, lightBy: "user" });
  expect([chosen.jobs.length, chosen.messages.length, chosen.cost.spentUsd], "choosing a light renders nothing").toEqual([before.jobs.length, before.messages.length, before.cost.spentUsd]);

  await expect(region(page).getByText(/approximate/i).first()).toBeVisible();
  for (const price of priceOf(chosen, 2)) await expect(startButton(page)).toContainText(price);
  await startTurn(page, project.id, () => startButton(page).click());
  await waitForRenders(request, project.id, 4);

  const after = await stateOf(request, project.id);
  const renders = after.artifacts.filter((artifact) => artifact.kind === "render");
  const older = before.artifacts.filter((artifact) => artifact.kind === "render");
  expect(older.filter(({ id }) => !renders.some((render) => render.id === id)), "the older versions are still there").toEqual([]);
  const added = renders.filter((render) => !older.some(({ id }) => id === render.id));
  expect(added.map((render) => render.meta.source).sort()).toEqual(after.views.map((view) => view.relPath).sort());
  expect(added.map((render) => render.meta.sun?.light)).toEqual([light, light]);

  const [view] = after.views;
  const first = older.find((render) => render.meta.source === view!.relPath)!;
  await page.goto(`${project.url}?phase=render&view=${view!.id}&show=one&version=1`);
  await expect(page.getByRole("main").getByText(first.meta.sun!.name)).toBeVisible();
});

test("sun: for one view the price is that of one view, and only that view gets a new version", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Sun for one view", views: ["street-side.jpg", "from-above.jpg"], renders: true });
  const put = await request.put(`/api/projects/${project.id}/sun`, { data: { light: "soft" } });
  expect(put.status(), "the light is chosen").toBe(200);
  await openSun(page, project.url);
  const state = await stateOf(request, project.id);
  const above = state.views.find((view) => /from above/i.test(view.name))!;

  for (const price of priceOf(state, 2)) await expect(startButton(page)).toContainText(price);
  // Chosen again until the page answers, as on a cold dev server.
  await expect(async () => {
    await region(page).getByRole("combobox", { name: /views to render/i }).selectOption({ label: above.name });
    for (const price of priceOf(state, 1)) await expect(startButton(page)).toContainText(price, { timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
  await startTurn(page, project.id, () => startButton(page).click());
  await waitForRenders(request, project.id, 3);
  const renders = (await stateOf(request, project.id)).artifacts.filter((artifact) => artifact.kind === "render");
  expect(renders.filter((render) => render.meta.source === above.relPath)).toHaveLength(2);
  expect(renders).toHaveLength(3);
});

test("sun: in a project without renders, the sides are found at the stated price, and then the sun is shown with why, the light can be chosen and the views rendered", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Sun first", views: ["street-side.jpg", "from-above.jpg"] });
  await openSun(page, project.url);
  const { requestHistory } = await stateOf(request, project.id);
  const find = region(page).getByRole("button", { name: /sides/i });
  await expect(find).toContainText(`$${limitOf(requestHistory, 2).toFixed(2)}`);
  const sun = async () => (await stateOf(request, project.id)).project.sun;
  await startTurn(page, project.id, () => find.click());
  await waitForRenders(request, project.id, 0);
  expect((await sun())?.why, "the assistant found the sun").toBeTruthy();
  await expect(region(page).getByText((await sun())!.why)).toBeVisible();
  expect((await stateOf(request, project.id)).artifacts, "finding the sides renders nothing").toEqual([]);

  await chooseAnotherLight(page, request, project.id);
  await startTurn(page, project.id, () => startButton(page).click());
  await waitForRenders(request, project.id, 2);
});
