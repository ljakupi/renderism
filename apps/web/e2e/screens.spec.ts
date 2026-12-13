// Issue #45: one example per screen, each starting from a seeded project. Copy one of these to add
// a browser test for a new interface criterion.
import { expect, seedProject, test } from "./support/harness.ts";

test("projects list: a project is listed and opens", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Listed project" });
  await page.goto("/");
  await page.getByRole("link", { name: /Listed project/ }).click();
  await expect(page).toHaveURL(new RegExp(`${project.url}$`));
  await expect(page.getByRole("heading", { level: 1, name: "Listed project" })).toBeVisible();
});

test("upload step: uploaded views are shown and the run can be started", async ({ page, request }) => {
  const project = await seedProject(request, { views: ["street-side.jpg", "from-above.jpg"] });
  await page.goto(project.url);
  await expect(page.getByRole("img", { name: "street-side.jpg", exact: true })).toBeVisible();
  await expect(page.getByRole("img", { name: "from-above.jpg", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Create renders" })).toBeEnabled();
});

test("brief: the brief the agent wrote is shown", async ({ page, request }) => {
  const project = await seedProject(request, { views: ["street-side.jpg"], renders: true });
  await page.goto(project.url);
  const brief = page.getByRole("region", { name: "Render brief" });
  await expect(brief.getByText("Building, site and materials")).toBeVisible();
  await expect(brief.getByText("Look", { exact: true })).toBeVisible();
});

test("gallery: every view has its render", async ({ page, request }) => {
  const project = await seedProject(request, { views: ["street-side.jpg", "from-above.jpg"], renders: true });
  await page.goto(project.url);
  const gallery = page.getByRole("region", { name: /^Renders/ });
  await expect(gallery.getByRole("img", { name: /^Render: / })).toHaveCount(2);
});

test("viewer: a render opens with the original to compare and the 4K download", async ({ page, request }) => {
  const project = await seedProject(request, { views: ["from-above.jpg"], renders: true });
  await page.goto(project.url);
  await page.getByRole("region", { name: /^Renders/ }).getByRole("img", { name: /^Render: / }).first().click();
  const viewer = page.getByRole("dialog");
  await expect(viewer.getByRole("img", { name: "Photoreal render" })).toBeVisible();
  await viewer.getByRole("button", { name: "Original" }).click();
  await expect(viewer.getByRole("img", { name: "Your original view" })).toBeVisible();
  await expect(viewer.getByRole("button", { name: /Download 4K/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
});
