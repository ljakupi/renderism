// Issue #45: the whole flow, as an architect goes through it, with the image model and the agent stubbed.
import { readFileSync } from "node:fs";
import { SAMPLE_VIEWS, sampleViewPath, expect, pngSize, test } from "./support/harness.ts";

test("whole flow: create a project, upload the sample views, get the brief and renders, compare, download 4K", async ({ page }) => {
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

  // Choose the start mode.
  await page.getByRole("button", { name: /I already have a design/ }).click();

  // Upload the sample-building fixture's views.
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: /Views of your design/ }).click();
  await (await chooser).setFiles(SAMPLE_VIEWS.map(sampleViewPath));
  for (const name of SAMPLE_VIEWS) await expect(page.getByRole("img", { name, exact: true })).toBeVisible();

  // Start the run.
  await page.getByRole("button", { name: "Create renders" }).click();

  // The brief appears.
  const brief = page.getByRole("region", { name: "Render brief" });
  await expect(brief.getByText("Building, site and materials")).toBeVisible({ timeout: 60_000 });
  await expect(brief.getByText(/Not written yet/)).toHaveCount(0);

  // Renders arrive in the gallery: one per uploaded view, and each image actually loads.
  const gallery = page.getByRole("region", { name: /^Renders/ });
  const renders = gallery.getByRole("img", { name: /^Render: / });
  await expect(renders).toHaveCount(SAMPLE_VIEWS.length, { timeout: 90_000 });
  for (const image of await renders.all()) {
    await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), { message: "the render image loads" }).toBe(true);
  }

  // Open the viewer.
  await renders.first().click();
  const viewer = page.getByRole("dialog");
  await expect(viewer.getByRole("img", { name: "Photoreal render" })).toBeVisible();

  // Use the compare slider.
  await viewer.getByRole("button", { name: "Compare" }).click();
  await expect(viewer.getByRole("img", { name: "Your original view" })).toBeVisible();
  const slider = viewer.getByRole("slider", { name: /original/i });
  await slider.focus();
  await page.keyboard.press("Home");
  await expect(slider).toHaveValue("0");
  await page.keyboard.press("End");
  await expect(slider).toHaveValue("100");

  // Press "Download 4K" and receive a file.
  const download = page.waitForEvent("download", { timeout: 60_000 });
  await viewer.getByRole("button", { name: /Download 4K/ }).click();
  const file = await (await download).path();
  const size = pngSize(readFileSync(file));
  expect(Math.max(size.width, size.height), `the 4K file is ${size.width} x ${size.height}`).toBeGreaterThanOrEqual(5000);
});
