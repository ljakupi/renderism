// Issue #45: the whole flow, as an architect goes through it, with the image model and the agent stubbed.
import { readFileSync } from "node:fs";
import { SAMPLE_VIEWS, sampleViewPath, expect, pngSize, seedProject, test } from "./support/harness.ts";

/**
 * A view's file name as the page may show it: the file name, or its name in the shot list (issue
 * #39: "street-side.jpg" is "Street side").
 */
const shown = (file: string) => new RegExp(file.replace(/\.[^.]+$/, "").split(/[-_ ]+/).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[-_ ]+"), "i");

test("whole flow: create a project, add the sample views in Model, start the renders in Look, see them in Render, open one view, compare, approve it, download 4K", async ({ page }) => {
  // Create a project.
  await page.goto("/");
  const form = page.getByRole("dialog");
  // On a cold dev server the button can be clicked before React has hydrated it: click until the form opens.
  await expect(async () => {
    await page.getByRole("button", { name: "New project" }).first().click();
    await expect(form).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
  await form.getByLabel("Title").fill("Whole flow");
  await form.getByRole("button", { name: "Create project" }).click();
  // The first visit compiles the project page on the dev server, which can take a while.
  await expect(page).toHaveURL(/\/projects\/[a-z0-9-]{8,64}$/, { timeout: 90_000 });
  await expect(page.getByRole("heading", { level: 1, name: "Whole flow" })).toBeVisible();

  // A new project opens in Model (issue #56), on its start screen (issue #57). Add the
  // sample-building fixture's views there with "Images of your design".
  await expect(page.getByRole("main").getByRole("heading", { name: "Model", exact: true })).toBeVisible();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("main").getByRole("button", { name: /images of your design|add views/i }).click();
  await (await chooser).setFiles(SAMPLE_VIEWS.map(sampleViewPath));
  const sheet = page.getByRole("main").getByRole("list", { name: /^Views\b/i });
  for (const name of SAMPLE_VIEWS) {
    const image = sheet.getByRole("listitem").filter({ hasText: shown(name) }).locator("img").first();
    await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), { message: `${name} is shown on the contact sheet` }).toBe(true);
  }

  // Start the run from Look.
  await page.getByRole("navigation", { name: "Phases" }).getByRole("link", { name: "Look", exact: true }).click();
  await expect(page).toHaveURL(/[?&]phase=look(&|$)/);
  await page.getByRole("main").getByRole("button", { name: "Create renders" }).click();

  // Renders arrive in Render: one per uploaded view, and each image actually loads.
  await page.getByRole("navigation", { name: "Phases" }).getByRole("link", { name: "Render", exact: true }).click();
  await expect(page).toHaveURL(/[?&]phase=render(&|$)/);
  const renders = page.getByRole("main").getByRole("img", { name: /^Render: / });
  await expect(renders).toHaveCount(SAMPLE_VIEWS.length, { timeout: 90_000 });
  for (const image of await renders.all()) {
    await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), { message: "the render image loads" }).toBe(true);
  }

  // Open the view on its own: One view, on the canvas, not in a dialog (issue #60).
  await renders.first().click();
  const main = page.getByRole("main");
  await expect(main.getByRole("img", { name: /^Render\b/ }).first()).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Compare with the original, from the rail.
  await page.getByRole("toolbar").getByRole("button", { name: /^Compare\b/ }).click();
  await expect(main.getByRole("img", { name: /^Original\b/ }).first()).toBeVisible();

  // Approve the view (issue #41), then press "Download 4K" and receive a file: on an approved view
  // it asks nothing first.
  await main.getByRole("button", { name: /^Approve\b/ }).first().click();
  const download = page.waitForEvent("download", { timeout: 60_000 });
  await main.getByRole("button", { name: /Download 4K/ }).click();
  const file = await (await download).path();
  const size = pngSize(readFileSync(file));
  expect(Math.max(size.width, size.height), `the 4K file is ${size.width} x ${size.height}`).toBeGreaterThanOrEqual(5000);
});

// Issue #45 (from screens.spec.ts, folded here by issue #82): the projects list.
test("projects list: a project is listed and opens", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Listed project" });
  await page.goto("/");
  await page.getByRole("link", { name: /Listed project/ }).click();
  await expect(page).toHaveURL(new RegExp(`${project.url}$`));
  await expect(page.getByRole("heading", { level: 1, name: "Listed project" })).toBeVisible();
});
