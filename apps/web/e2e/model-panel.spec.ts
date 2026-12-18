// Issue #31 (S3 · "what's in your file"): the panel of a SketchUp file in Model. How it looks (the
// swatches, the thumbnail, the layout) is reviewed in the running app; what the server knows of a file is in
// packages/blender/test/model-files.test.ts. Since #152 an added file is read into a scene of its own, which has its
// saved views. A project from before has the record that Blender's import left instead, and no job scene.import.
//
// What these tests find in the page: once the file has been read, a list named "Materials", one named "Tags" and one
// named "Saved views", or "Saved scenes" for a file of before, each also with its number before it ("27 materials").
// They hold the names as the file has them, and are there without pressing anything.
import { randomUUID } from "node:crypto";
import { copyFileSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { expect, seedProject, test } from "./support/harness.ts";

const SKP_PATH = resolve(dirname(fileURLToPath(import.meta.url)), "../../../evals/fixtures/modern-house/modern-house-furnished.skp");
const dataDir = () => join(process.env.RENDERISM_E2E_DIR ?? "", "data");
const main = (page: Page) => page.getByRole("main");
const list = (page: Page, name: "materials" | "tags" | "saved views?" | "saved scenes?") => main(page).getByRole("list", { name: new RegExp(`^(\\d+ )?${name}\\b`, "i") });

/** Add a file with the button of the empty canvas. On a cold dev server it can be clicked before it works: click until the chooser opens. */
async function addModelFile(page: Page, file: string | { name: string; mimeType: string; buffer: Buffer }) {
  await expect(async () => {
    const chooser = page.waitForEvent("filechooser", { timeout: 2_000 });
    chooser.catch(() => {});
    await main(page).getByRole("button", { name: /a sketchup file|add a model file/i }).click();
    await (await chooser).setFiles(file);
  }).toPass({ timeout: 60_000 });
}
/** A project from before #152: its file is there with the record of Blender's import, and nothing has read it since. */
function addFileImportedByBlender(projectId: string, scenes: string[]) {
  const [source, relPath] = ["inputs/before.skp", "scene/import-before.json"];
  const folder = join(dataDir(), "projects", projectId);
  for (const name of ["inputs", "scene"]) mkdirSync(join(folder, name), { recursive: true });
  copyFileSync(SKP_PATH, join(folder, source));
  const cameras = scenes.map((name) => ({ name, object: name, projection: "perspective", fovDeg: 35, hiddenTags: [] }));
  writeFileSync(join(folder, relPath), JSON.stringify({ source, counts: { objects: 1439, materials: 27, cameras: cameras.length }, cameras, skipped: [], site: { ground: false, neighbours: false } }));
  const database = new DatabaseSync(join(dataDir(), "renderism.sqlite"));
  try {
    database.prepare("INSERT INTO inputs (id, project_id, kind, filename, rel_path, size_bytes, created_at) VALUES (?, ?, 'model_3d', 'before.skp', ?, ?, ?)")
      .run(randomUUID(), projectId, source, statSync(SKP_PATH).size, Date.now());
    database.prepare("INSERT INTO artifacts (id, project_id, kind, rel_path, label, meta, created_at) VALUES (?, ?, 'scene_import', ?, 'before.skp', ?, ?)")
      .run(randomUUID(), projectId, relPath, JSON.stringify({ source }), Date.now());
  } finally {
    database.close();
  }
}

test("after the fixture is added, the panel shows its 27 materials, the tags apart from them and, once it is read, its own saved view by name", async ({ page, request }) => {
  test.setTimeout(480_000); // reading the file takes 10 to 45 s, and longer on a busy machine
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

  const importing = async () => {
    const state = (await (await request.get(`/api/projects/${project.id}/state`)).json()) as { jobs: { type: string; status: string }[] };
    return state.jobs.find((job) => job.type === "scene.import")?.status;
  };
  await expect.poll(importing, { timeout: 300_000, message: "the file is read into a scene" }).toBe("succeeded");
  await expect(list(page, "saved views?").getByText("Scene 1", { exact: true })).toBeVisible();
  await expect(materials.getByText("Cladding Stucco White", { exact: true })).toBeVisible();
});

test("a file that Blender imported before, with no reading into a scene, still shows the saved scenes of that record", async ({ page, request }) => {
  const project = await seedProject(request, { title: "From before" });
  addFileImportedByBlender(project.id, ["Scene 1", "Garden side"]);
  await page.goto(`${project.url}?phase=model`);
  for (const scene of ["Scene 1", "Garden side"]) await expect(list(page, "saved scenes?").getByText(scene, { exact: true })).toBeVisible();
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
