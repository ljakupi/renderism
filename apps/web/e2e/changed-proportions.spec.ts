// Issue #67: a view in proportions the image model does not return (a 6:1 panorama) comes back in
// other proportions, and the render's result in the chat says so. The image model is the stand-in,
// which assumes the model answers in the nearest proportions it accepts (owner's decision, 2026-12-15).
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, seedProject, test, waitForRenders } from "./support/harness.ts";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
// sharp is a dependency of @renderism/render; the web app does not depend on it directly.
const sharp: any = createRequire(join(repoRoot, "packages/render/package.json"))("sharp");

test("proportions: a view whose proportions the image model does not return is rendered, and the chat says the proportions changed", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Panorama" });
  const panorama: Buffer = await sharp({ create: { width: 1800, height: 300, channels: 3, background: "#b8a999" } }).jpeg().toBuffer();
  const upload = await request.post(`/api/projects/${project.id}/inputs`, {
    multipart: { file: { name: "panorama.jpg", mimeType: "image/jpeg", buffer: panorama }, kind: "snapshot" },
  });
  expect(upload.status(), await upload.text()).toBe(201);
  const chat = await request.post(`/api/projects/${project.id}/chat`, { data: { text: "Make photoreal renders of my uploaded views." } });
  expect(chat.status(), await chat.text()).toBe(202);
  await waitForRenders(request, project.id, 1);

  await page.goto(project.url);
  const assistant = page.getByRole("complementary", { name: "Assistant" });
  // The result of the render call is under its row in the chat; the picture below the row is a
  // button of the same name, so the first one is the row. On a cold dev server the row can be
  // clicked before React has hydrated it: click until the result opens.
  const result = assistant.getByText(/Render saved as/);
  await expect(async () => {
    await assistant.getByRole("button", { name: /Rendering: / }).first().click();
    await expect(result).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
  await expect(result, "the warning that the proportions changed").toContainText(/proportions differ/i);
});
