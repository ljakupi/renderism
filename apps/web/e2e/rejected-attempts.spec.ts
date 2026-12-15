// Issue #22: an attempt whose camera moved (stored with meta.rejected = true) does not appear among a
// view's versions unless the user asks to see it. The stand-in image model never moves the camera,
// so the first of two renders is marked as rejected in the run's own database.
//
// What this test finds in the page: One view's list of versions with a control "Version n" for each
// (as in one-view.spec.ts), and, while the view has rejected attempts, a button, checkbox or switch
// whose name contains "rejected" that shows them.
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { APIRequestContext } from "@playwright/test";
import { expect, seedProject, test, waitForRenders } from "./support/harness.ts";

type Render = { id: string; kind: string; relPath: string; createdAt: number };

/** A project with one view rendered twice by the stand-in agent; its renders, oldest first. */
async function renderedTwice(request: APIRequestContext, title: string) {
  const project = await seedProject(request, { title, views: ["from-above.jpg"], renders: true });
  const again = await request.post(`/api/projects/${project.id}/chat`, { data: { text: "Make photoreal renders of my uploaded views." } });
  expect(again.status(), await again.text()).toBe(202);
  await waitForRenders(request, project.id, 2);
  const { artifacts } = (await (await request.get(`/api/projects/${project.id}/state`)).json()) as { artifacts: Render[] };
  const [first, second] = artifacts.filter((a) => a.kind === "render").sort((a, b) => a.createdAt - b.createdAt) as [Render, Render];
  return { project, first, second };
}
function markRejected(render: Render) {
  const database = new DatabaseSync(join(process.env.RENDERISM_E2E_DIR ?? "", "data", "renderism.sqlite"));
  try {
    database.prepare("UPDATE artifacts SET meta = json_set(meta, '$.rejected', json('true')) WHERE id = ?").run(render.id);
  } finally {
    database.close();
  }
}
/** The render's path without its extension, as the addresses of its file and its copies hold it. */
const stem = (render: Render) => `${render.relPath.replace(/\.png$/, "")}.`;

test("a rejected attempt is not among a view's versions, also not with the arrow keys, until the user asks to see it; then it can be shown", async ({ page, request }) => {
  const { project, first, second } = await renderedTwice(request, "Rejected attempt");
  markRejected(first);

  const canvas = page.getByRole("main");
  const version = (n: number) => canvas.getByRole("list", { name: /versions/i }).getByRole("button", { name: new RegExp(`\\bVersion ${n}\\b`) });
  const shows = (render: Render) =>
    expect.poll(() => canvas.getByRole("img", { name: /^Render\b/ }).first().evaluate((img: HTMLImageElement) => decodeURIComponent(img.currentSrc || img.src)), { message: `the canvas shows ${render.relPath}` })
      .toContain(stem(render));
  const live = page.waitForRequest((asked) => asked.url().includes(`/api/projects/${project.id}/events`));
  await page.goto(`${project.url}?phase=render`);
  await live; // the page is live: a click before that does nothing
  await canvas.getByRole("button", { name: "One view", exact: true }).click();

  await expect(version(2)).toBeVisible();
  await shows(second);
  await expect(version(1), "the rejected attempt is not listed").toHaveCount(0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(500);
  await shows(second);

  const named = { name: /rejected/i };
  await canvas.getByRole("button", named).or(canvas.getByRole("checkbox", named)).or(canvas.getByRole("switch", named)).first().click();
  await version(1).click();
  await shows(first);
});

test("the project list shows a project by its newest render that was not rejected, and never by a rejected one", async ({ page, request }) => {
  const { project, first, second } = await renderedTwice(request, "Cover of a rejected attempt");
  const cover = page.getByRole("link", { name: project.title }).locator("img");
  const coverFile = () => cover.evaluate((img: HTMLImageElement) => decodeURIComponent(img.src));

  await page.goto("/");
  expect(await coverFile(), "the newest render, while none is rejected").toContain(stem(second));
  markRejected(second);
  await page.goto("/");
  expect(await coverFile(), "the newest render that was not rejected").toContain(stem(first));
  markRejected(first);
  await page.goto("/");
  await expect(page.getByRole("link", { name: project.title })).toBeVisible();
  await expect(cover, "no render is left to show").toHaveCount(0);
});
