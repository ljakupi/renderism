// Issue #45: one example per screen, each starting from a seeded project. Copy one of these to add
// a browser test for a new interface criterion.
import { expect, seedProject, test } from "./support/harness.ts";

/**
 * A view's file name as the page may show it: the file name, or its name in the shot list (issue
 * #39: "street-side.jpg" is "Street side").
 */
const shown = (file: string) => new RegExp(file.replace(/\.[^.]+$/, "").split(/[-_ ]+/).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[-_ ]+"), "i");

test("projects list: a project is listed and opens", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Listed project" });
  await page.goto("/");
  await page.getByRole("link", { name: /Listed project/ }).click();
  await expect(page).toHaveURL(new RegExp(`${project.url}$`));
  await expect(page.getByRole("heading", { level: 1, name: "Listed project" })).toBeVisible();
});

// Issue #56: each part of the project screen now lives in its phase (?phase=model|look|render|deliver).

// Issue #57: the views are a contact sheet, a list named "Views" with one item per view.
test("Model: the added views are shown on the contact sheet", async ({ page, request }) => {
  const project = await seedProject(request, { views: ["street-side.jpg", "from-above.jpg"] });
  await page.goto(`${project.url}?phase=model`);
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { name: "Model", exact: true })).toBeVisible();
  const sheet = main.getByRole("list", { name: /^Views\b/i });
  for (const name of ["street-side.jpg", "from-above.jpg"]) {
    await expect(sheet.getByRole("listitem").filter({ hasText: shown(name) }).locator("img").first()).toBeVisible();
  }
});

test("first renders (Look): the run can be started once there are views", async ({ page, request }) => {
  const project = await seedProject(request, { views: ["street-side.jpg", "from-above.jpg"] });
  // Views but no brief and no renders: the project opens in Look.
  await page.goto(project.url);
  await expect(page.getByRole("main").getByRole("heading", { name: "Look", exact: true })).toBeVisible();
  await expect(page.getByRole("main").getByRole("button", { name: "Create renders" })).toBeEnabled();
});

test("brief: it stays in the data for the agent, and the page no longer shows it as a section", async ({ page, request }) => {
  const project = await seedProject(request, { views: ["street-side.jpg"], renders: true });
  const state = (await (await request.get(`/api/projects/${project.id}/state`)).json()) as { project: { briefScene: string; briefLook: string } };
  expect(state.project.briefScene.length, "the agent wrote the brief").toBeGreaterThan(0);
  expect(state.project.briefLook.length, "the agent wrote the look").toBeGreaterThan(0);
  for (const phase of ["model", "look", "render", "deliver"]) {
    await page.goto(`${project.url}?phase=${phase}`);
    await expect(page.getByRole("main").getByRole("heading").first()).toBeVisible();
    await expect(page.getByRole("region", { name: "Render brief" }), `${phase}: the brief as a section`).toHaveCount(0);
  }
});

test("gallery (Render): every view has its render", async ({ page, request }) => {
  const project = await seedProject(request, { views: ["street-side.jpg", "from-above.jpg"], renders: true });
  await page.goto(`${project.url}?phase=render`);
  await expect(page.getByRole("main").getByRole("heading", { name: "Render", exact: true })).toBeVisible();
  await expect(page.getByRole("main").getByRole("img", { name: /^Render: / })).toHaveCount(2);
});

test("deliver: one row per view with its chosen render", async ({ page, request }) => {
  const project = await seedProject(request, { views: ["street-side.jpg", "from-above.jpg"], renders: true });
  await page.goto(`${project.url}?phase=deliver`);
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { name: "Deliver", exact: true })).toBeVisible();
  await expect(main.getByText(/street.side/i).first()).toBeVisible();
  await expect(main.getByText(/from.above/i).first()).toBeVisible();
});

// Issue #60: a render is looked at on the canvas (Render, One view), not in a dialog.
test("one view (Render): a render opens on the canvas, with the original to compare and the 4K download", async ({ page, request }) => {
  const project = await seedProject(request, { views: ["from-above.jpg"], renders: true });
  await page.goto(`${project.url}?phase=render`);
  await page.getByRole("main").getByRole("img", { name: /^Render: / }).first().click();
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { name: /from.above/i })).toBeVisible();
  await expect(main.getByRole("img", { name: /^Render\b/ }).first()).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("toolbar").getByRole("button", { name: /^Compare\b/ }).click();
  await expect(main.getByRole("img", { name: /^Original\b/ }).first()).toBeVisible();
  await expect(main.getByRole("button", { name: /Download 4K/ })).toBeVisible();
});
