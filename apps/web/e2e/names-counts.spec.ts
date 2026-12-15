// Issue #73 (W19 · Views panel names and honest counts): with 20 views of which 8 have a render,
// Look and Render say so ("8 of 20", in the words of coverageLine in lib/render-states.ts, whose
// wording is tested in test/names-counts.test.ts), and the panel names views without the file
// extension. How much of a long name the panel shows, its row height and the layout at 1440, 1280
// and 1024 px are reviewed in the running app (.claude/rules/testing.md).
//
// The image model and the agent are stubbed: the stand-in agent renders every included view.
// Eight views are rendered first, then twelve more are added, so 8 of 20 have a render.
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { APIRequestContext, Page } from "@playwright/test";
import { expect, seedProject, test, waitForRenders } from "./support/harness.ts";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
// sharp is a dependency of @renderism/render; the web app does not depend on it directly.
const sharp: any = createRequire(join(repoRoot, "packages/render/package.json"))("sharp");

/** Loaded per test, so a missing export fails the test, not the file. */
const states = () => import("../lib/render-states.ts") as Promise<{ coverageLine?: (coverage: { rendered: number; total: number }) => string }>;

const canvas = (page: Page) => page.getByRole("main");
const viewsPanel = (page: Page) => page.getByRole("region", { name: /^Views/ }).or(page.getByRole("complementary", { name: /^Views/ }));

/** Exported views share a long prefix; these differ only after their 40th character. */
const fileName = (n: number) => `Garden side looking north from the terrace - view ${String(n).padStart(2, "0")}.jpg`;

/** A plain image of its own colour, so every view is a different file. */
async function viewImage(n: number): Promise<Buffer> {
  return sharp({ create: { width: 1200, height: 600, channels: 3, background: { r: (n * 37) % 256, g: (n * 71) % 256, b: (n * 113) % 256 } } }).jpeg().toBuffer();
}

async function upload(request: APIRequestContext, projectId: string, n: number) {
  const response = await request.post(`/api/projects/${projectId}/inputs`, {
    multipart: { file: { name: fileName(n), mimeType: "image/jpeg", buffer: await viewImage(n) }, kind: "snapshot" },
  });
  expect(response.status(), await response.text()).toBe(201);
}

test("with 20 views and 8 rendered, Look and Render state 8 of 20", async ({ page, request }) => {
  test.setTimeout(300_000);
  const { coverageLine } = await states();
  expect(typeof coverageLine, "lib/render-states.ts exports coverageLine").toBe("function");
  const line = coverageLine!({ rendered: 8, total: 20 });

  const project = await seedProject(request, { title: "Twenty views, eight rendered" });
  for (let n = 1; n <= 8; n++) await upload(request, project.id, n);
  const chat = await request.post(`/api/projects/${project.id}/chat`, { data: { text: "Make photoreal renders of my uploaded views." } });
  expect(chat.status(), await chat.text()).toBe(202);
  await waitForRenders(request, project.id, 8, 180_000);
  for (let n = 9; n <= 20; n++) await upload(request, project.id, n);

  await page.goto(`${project.url}?phase=look`);
  await expect(canvas(page), "Look says how many views have a render out of how many there are").toContainText(line);

  await page.goto(`${project.url}?phase=render`);
  await expect(canvas(page), "Render says how many views have a render out of how many there are").toContainText(line);
});

test("the panel names views without the file extension", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Long names" });
  await upload(request, project.id, 8);
  await upload(request, project.id, 9);
  await page.goto(project.url);

  const panel = viewsPanel(page);
  await expect(panel, "the first view is in the panel").toContainText(/view 08/i);
  await expect(panel, "the second view is in the panel").toContainText(/view 09/i);
  await expect(panel, "no name in the panel carries the file extension").not.toContainText(/\.jpe?g/i);
});
