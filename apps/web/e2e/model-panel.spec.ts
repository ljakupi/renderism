// Issue #31 (S3 · "what's in your file"): the panel of a SketchUp file in Model. How it looks (the
// swatches, the thumbnail, the layout) is reviewed in the running app; what the server knows of a file is in
// packages/blender/test/model-files.test.ts. The app under test has no Blender, so the record of the import
// is put there by the test.
//
// What these tests find in the page: once the file has been read, a list named "Materials" and one named "Tags", and
// "Saved scenes" once it has been imported, each also with its number before it ("27 materials"). They hold the names
// as the file has them, and are there without pressing anything.
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import type { APIRequestContext, Page } from "@playwright/test";
import { expect, seedProject, test } from "./support/harness.ts";

const SKP_PATH = resolve(dirname(fileURLToPath(import.meta.url)), "../../../evals/fixtures/modern-house/modern-house-furnished.skp");
const dataDir = () => join(process.env.RENDERISM_E2E_DIR ?? "", "data");
const main = (page: Page) => page.getByRole("main");
const list = (page: Page, name: "materials" | "tags" | "saved scenes") => main(page).getByRole("list", { name: new RegExp(`^(\\d+ )?${name}\\b`, "i") });

/** Add a file with the button of the empty canvas. On a cold dev server it can be clicked before it works: click until the chooser opens. */
async function addModelFile(page: Page, file: string | { name: string; mimeType: string; buffer: Buffer }) {
  await expect(async () => {
    const chooser = page.waitForEvent("filechooser", { timeout: 2_000 });
    chooser.catch(() => {});
    await main(page).getByRole("button", { name: /a sketchup file|add a model file/i }).click();
    await (await chooser).setFiles(file);
  }).toPass({ timeout: 60_000 });
}
async function sourceOf(request: APIRequestContext, projectId: string): Promise<string> {
  const state = (await (await request.get(`/api/projects/${projectId}/state`)).json()) as { inputs: { relPath: string }[] };
  return state.inputs[0]!.relPath;
}

test("after the fixture is added, the panel shows its 27 materials, the tags apart from them and, once it is imported, the saved scenes by name", async ({ page, request }) => {
  const project = await seedProject(request, { title: "What is in the file" });
  await page.goto(`${project.url}?phase=model`);
  await addModelFile(page, SKP_PATH);

  const materials = list(page, "materials");
  for (const name of ["Cladding Stucco White", "Translucent Glass Gray", "images-11", "Color_000"]) await expect(materials.getByText(name, { exact: true })).toBeVisible();
  await expect(main(page).getByText(/\b27\b/).first()).toBeVisible();
  for (const tag of ["1st floor", "2nd floor", "roof"]) {
    await expect(list(page, "tags").getByText(tag, { exact: true })).toBeVisible();
    await expect(materials.getByText(tag, { exact: true })).toHaveCount(0);
  }

  // What the import leaves (packages/blender/src/skp-import.ts), with two scenes.
  const source = await sourceOf(request, project.id);
  const relPath = "scene/import-e2e.json";
  const cameras = ["Scene 1", "Garden side"].map((name) => ({ name, object: name, projection: "perspective", fovDeg: 35, hiddenTags: [] }));
  mkdirSync(join(dataDir(), "projects", project.id, "scene"), { recursive: true });
  writeFileSync(join(dataDir(), "projects", project.id, relPath), JSON.stringify({ source, counts: { objects: 1439, materials: 27, cameras: 2 }, cameras, skipped: [], site: { ground: false, neighbours: false } }));
  const database = new DatabaseSync(join(dataDir(), "renderism.sqlite"));
  try {
    database.prepare("INSERT INTO artifacts (id, project_id, kind, rel_path, label, meta, created_at) VALUES (?, ?, 'scene_import', ?, 'modern-house-furnished.skp', ?, ?)")
      .run(randomUUID(), project.id, relPath, JSON.stringify({ source }), Date.now());
  } finally {
    database.close();
  }
  await page.reload();
  for (const scene of ["Scene 1", "Garden side"]) await expect(list(page, "saved scenes").getByText(scene, { exact: true })).toBeVisible();
  await expect(materials.getByText("Cladding Stucco White", { exact: true })).toBeVisible();
});

test("a file that could not be read says why in its panel", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Not a model" });
  await page.goto(`${project.url}?phase=model`);
  await addModelFile(page, { name: "notes.skp", mimeType: "application/octet-stream", buffer: Buffer.from("Notes about the house.") });
  const reason = async () => {
    const state = (await (await request.get(`/api/projects/${project.id}/state`)).json()) as { jobs: { type: string; reason: string | null }[] };
    return state.jobs.find((job) => job.type === "skp.materials")?.reason ?? "";
  };
  await expect.poll(reason).not.toBe("");
  await expect(main(page).getByText(await reason()).first()).toBeVisible();
});
