// Issue #151 (M2 · Model views): the flow only a browser can show. A project holds a model file and a
// small published scene revision of it with two saved views, written by the test with SceneWriter (M1),
// so neither the SketchUp nor the FBX reader is needed. In Model, the card of the model file offers
// "Add as a view" for each saved view; the views added are moved in the views panel and kept after a
// reload, with their route. How the shot list shows the route and "needs a camera" is reviewed in the
// app; what is stored and refused is tested without a browser (packages/core/test/model-views.test.ts,
// apps/web/test/model-views-route.test.ts).
//
// How these tests find things, as a user does: the saved view's name in a list item of the main area,
// with a button "Add as a view" in it; the views panel (a region or complementary named "Views ...")
// with a list item per view and, in it, a button "Move <name> up" (shown on hover, if not always).
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { APIRequestContext, Page } from "@playwright/test";
import { writeSceneFolder } from "../../../packages/core/test/support/model-scene.ts";
import { expect, seedProject, test, type SeedOptions } from "./support/harness.ts";

type View = { id: string; name: string; route: string; revision?: number; source?: { savedViewId: string | null } | null };
const dataDir = () => join(process.env.RENDERISM_E2E_DIR ?? "", "data");
const main = (page: Page) => page.getByRole("main");
const viewsPanel = (page: Page) => page.getByRole("region", { name: /^Views/ }).or(page.getByRole("complementary", { name: /^Views/ }));
const row = (page: Page, name: string) => viewsPanel(page).getByRole("listitem").filter({ hasText: name });
const viewsOf = async (request: APIRequestContext, projectId: string) => {
  const response = await request.get(`/api/projects/${projectId}/views`);
  expect(response.status(), await response.text()).toBe(200);
  return ((await response.json()) as { views: View[] }).views;
};

/** Upload a model file and publish a scene revision of it, as the scene import does. */
async function projectWithPublishedScene(request: APIRequestContext, seed: SeedOptions = {}) {
  const project = await seedProject(request, { title: "Model views", ...seed });
  const upload = await request.post(`/api/projects/${project.id}/inputs`, {
    multipart: { file: { name: "house.skp", mimeType: "application/octet-stream", buffer: Buffer.from("A stand-in for a SketchUp file.") } },
  });
  expect(upload.status(), await upload.text()).toBe(201);
  const [input] = ((await upload.json()) as { inputs: { id: string; relPath: string; filename: string }[] }).inputs;
  const revision = randomUUID().replaceAll("-", "").slice(0, 16);
  await writeSceneFolder(join(dataDir(), "projects", project.id, "scenes", revision), input!.filename);
  const database = new DatabaseSync(join(dataDir(), "renderism.sqlite"));
  try {
    database.prepare("INSERT INTO artifacts (id, project_id, kind, rel_path, label, meta, created_at) VALUES (?, ?, 'scene_revision', ?, ?, ?, ?)")
      .run(randomUUID(), project.id, `scenes/${revision}/scene.json`, input!.filename, JSON.stringify({ source: input!.relPath, sceneRevision: revision }), Date.now());
  } finally {
    database.close();
  }
  return { ...project, inputId: input!.id, sceneRevision: revision };
}

test("model views: two views added from the saved views of the model file, one moved to first place, keep their place and their route after a reload", async ({ page, request }) => {
  const project = await projectWithPublishedScene(request);
  await page.goto(`${project.url}?phase=model`);

  for (const saved of ["Scene 1", "Garden side"]) {
    const before = (await viewsOf(request, project.id)).length;
    const item = main(page).getByRole("listitem").filter({ hasText: saved });
    await item.getByRole("button", { name: /add as a view/i }).click();
    await expect.poll(async () => (await viewsOf(request, project.id)).length, { message: `the view from ${saved} is stored` }).toBe(before + 1);
  }
  const added = await viewsOf(request, project.id);
  expect(added.map((view) => view.route), "both are model views").toEqual(["model", "model"]);
  const [first, second] = added as [View, View];
  expect(first.id).not.toBe(second.id);

  await expect(row(page, second.name)).toBeVisible();
  await row(page, second.name).hover();
  await row(page, second.name).getByRole("button", { name: /move.*\bup\b/i }).click();
  await expect.poll(async () => (await viewsOf(request, project.id)).map((view) => view.id), { message: "the new order is stored" }).toEqual([second.id, first.id]);

  await page.reload();
  await expect(row(page, second.name)).toBeVisible();
  const kept = await viewsOf(request, project.id);
  expect(kept.map((view) => [view.id, view.route]), "after a reload the views, their order and their route are kept").toEqual([[second.id, "model"], [first.id, "model"]]);
  const panel = await viewsPanel(page).getByRole("listitem").allTextContents();
  const shown = panel.map((text) => [second.name, first.name].find((name) => text.includes(name))).filter(Boolean);
  expect(shown, "the panel lists them in the stored order").toEqual([second.name, first.name]);
});

// Added after GREEN. The count is made in the page, so nothing below the browser shows it. Render
// states how many of its views are approved ("1 of 1 approved"); only the two numbers are read here.
test("model views: Render's count of approved views is of the image views, without the model view", async ({ page, request }) => {
  const project = await projectWithPublishedScene(request, { views: ["street-side.jpg"], renders: true });
  const added = await request.post(`/api/projects/${project.id}/views`, {
    data: { inputId: project.inputId, sceneRevision: project.sceneRevision, savedViewId: null, name: "Over the hedge", group: null, aspect: null },
  });
  expect(added.status(), await added.text()).toBe(201);
  const image = (await viewsOf(request, project.id)).find((view) => view.route === "image")!;
  const state = (await (await request.get(`/api/projects/${project.id}/state`)).json()) as { artifacts: { kind: string; relPath: string }[] };
  const render = state.artifacts.find((artifact) => artifact.kind === "render")!;
  const approved = await request.patch(`/api/views/${image.id}`, { data: { review: "approved", render: render.relPath } });
  expect(approved.ok(), await approved.text()).toBe(true);

  await page.goto(`${project.url}?phase=render`);
  await expect(row(page, "Over the hedge")).toBeVisible();
  await expect(main(page).getByText(/^1 of 1 approved/i)).toBeVisible();
});
