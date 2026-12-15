// Issue #44 (W6 · Download all), the two flows in Deliver: one zip of the ticked views at working
// size, and one in 4K after the page has stated how many 4K versions are still to be made and what
// they cost. What goes in the zip is specified in packages/render/test/download-all.test.ts and the
// route in test/download-all.test.ts; these tests check that the flows work from the page, and
// assert on what happened: the file saved, what the server made and charged.
// How the footer, the checkboxes and the question look and are worded is reviewed in the running app.
//
// What these tests find in the page (the canvas is the page's main region):
// - Each view with a render is a row (or list item) of Deliver holding its name, with a checkbox
//   that ticks it for the zip; every row is ticked when the page opens.
// - Outside the rows, the canvas has the two zip downloads: a control whose name says download and
//   not 4K (working size), and one whose name says download and 4K.
// - The 4K one first asks, in a dialog (role dialog or alertdialog) that states the number of new
//   4K versions and their total price; Escape closes it and nothing is made; its button whose
//   name says download, 4K or yes makes the missing 4K versions (POST .../download) and then saves
//   the zip.
// - Both zips are saved by the browser straight from GET /api/projects/<id>/download (the 4K one
//   with size=4k), as a link does, never from a copy fetched into the page (a blob: address): a
//   zip of 4K files is too large to hold in the page's memory.
// - The count and the price the question states come from the server
//   (GET /api/projects/<id>/download/plan), so they are what the server will make and charge.
// The image model is the stand-in: a 4K file is free and immediate here, and the project is still
// charged the estimate for each (PRICE_4K_USD), which is what the charges are read from.
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { PRICE_4K_USD } from "@renderism/core/estimates";
import { expect, pngSize, sampleViewPath, seedProject, test, waitForRenders } from "./support/harness.ts";
import { readZip, type ZipEntry } from "../../../packages/render/test/support/read-zip.ts";

type StateView = { id: string; relPath: string; name: string };
type StateArtifact = { kind: string; relPath: string; createdAt: number; meta: Record<string, unknown> };
type StateJob = { type: string; status: string };
type ProjectState = { views: StateView[]; artifacts: StateArtifact[]; jobs: StateJob[]; cost: { spentUsd: number } };

const STREET = /street.side/i;
const ABOVE = /from.above/i;
const GARDEN = /garden.side/i;
const DOWNLOAD = /download(?!.*4k)/i;
const DOWNLOAD_4K = /download.*4k/i;

const canvas = (page: Page) => page.getByRole("main");
const control = (scope: Locator | Page, name: RegExp) => scope.getByRole("link", { name }).or(scope.getByRole("button", { name }));
const question = (page: Page) => page.getByRole("dialog").or(page.getByRole("alertdialog"));
/** Deliver's entry that names the view and has a working-size Download. */
const row = (page: Page, name: RegExp) =>
  canvas(page).getByRole("row").or(canvas(page).getByRole("listitem")).filter({ hasText: name }).filter({ has: control(page, DOWNLOAD) }).first();

/** The canvas's download control of this kind that is not in a row of the list: the zip download. */
async function zipControl(page: Page, name: RegExp): Promise<Locator> {
  const candidates = control(canvas(page), name);
  await expect(candidates.first()).toBeVisible();
  const found: Locator[] = [];
  for (const candidate of await candidates.all()) {
    const inRow = await candidate.evaluate((element) => element.closest('[role="row"], tr, [role="listitem"], li, [role="toolbar"], [role="dialog"]') !== null);
    if (!inRow) found.push(candidate);
  }
  expect(found.length, `one ${name} control outside the rows, for the zip`).toBe(1);
  return found[0]!;
}

async function stateOf(request: APIRequestContext, projectId: string): Promise<ProjectState> {
  return (await (await request.get(`/api/projects/${projectId}/state`)).json()) as ProjectState;
}
const viewNamed = (state: ProjectState, name: RegExp) => {
  const view = state.views.find((candidate) => name.test(candidate.name));
  if (!view) throw new Error(`no view named ${name}`);
  return view;
};
const chosenOf = (state: ProjectState, view: StateView) => {
  const renders = state.artifacts.filter((a) => a.kind === "render" && a.meta.source === view.relPath).sort((a, b) => a.createdAt - b.createdAt);
  return renders.find((a) => a.meta.final) ?? renders.at(-1);
};
const upscales = (state: ProjectState) => state.jobs.filter((job) => job.type === "render.upscale" && job.status === "succeeded").length;

/** A project whose views (sample building, plus garden side when asked) are rendered and approved. */
async function seed(request: APIRequestContext, title: string, withGarden: boolean) {
  const project = await seedProject(request, { title, views: ["street-side.jpg", "from-above.jpg"] });
  if (withGarden) {
    const upload = await request.post(`/api/projects/${project.id}/inputs`, {
      multipart: { file: { name: "garden-side.jpg", mimeType: "image/jpeg", buffer: readFileSync(sampleViewPath("street-side.jpg")) }, kind: "snapshot" },
    });
    expect(upload.status(), await upload.text()).toBe(201);
  }
  const chat = await request.post(`/api/projects/${project.id}/chat`, { data: { text: "Make photoreal renders of my uploaded views." } });
  expect(chat.status(), await chat.text()).toBe(202);
  await waitForRenders(request, project.id, withGarden ? 3 : 2);
  // Approved, so that every view is in Deliver's first list and nothing about approval is asked here.
  const state = await stateOf(request, project.id);
  for (const view of state.views) {
    const chosen = chosenOf(state, view);
    if (!chosen) continue;
    const approved = await request.patch(`/api/views/${view.id}`, { data: { review: "approved", render: chosen.relPath } });
    expect(approved.ok(), await approved.text()).toBe(true);
  }
  return project;
}

async function openDeliver(page: Page, url: string) {
  await page.goto(`${url}?phase=deliver`);
  await expect(row(page, STREET)).toBeVisible();
}
/**
 * The zip the browser saved, and the address it saved it from. A zip of 4K files is large, so the
 * browser must save it from the server as it arrives (a link to the download route), not from a
 * copy fetched into the page's memory first (a blob: or data: address).
 */
async function savedZip(download: Promise<import("@playwright/test").Download>): Promise<{ name: string; url: URL; entries: ZipEntry[] }> {
  const saved = await download;
  return { name: saved.suggestedFilename(), url: new URL(saved.url()), entries: readZip(readFileSync(await saved.path())) };
}
/** The download came straight from the project's download route, not from the page's memory. */
function fromTheServer(url: URL, projectId: string) {
  expect(url.protocol, `the browser saved ${url.href} from the server, not from a copy in the page`).toMatch(/^https?:$/);
  expect(url.pathname, "the browser saved it from the project's download route").toBe(`/api/projects/${projectId}/download`);
}
const images = (entries: ZipEntry[]) => entries.filter((entry) => /\.(png|jpe?g)$/i.test(entry.name));

// =============================================================================================
// Criteria: the working-size zip has one file per included view with readable names in
// shot-list order; the notes file lists every view.
// =============================================================================================

test("download all: the working-size zip holds the ticked views in shot-list order with the notes file, charges nothing, and leaves out a row that is unticked", async ({ page, request }) => {
  const project = await seed(request, "Download all", false);
  let state = await stateOf(request, project.id);
  // The user's order: from above first.
  const order = [viewNamed(state, ABOVE).id, viewNamed(state, STREET).id];
  const reordered = await request.patch(`/api/projects/${project.id}/views`, { data: { order } });
  expect(reordered.ok(), await reordered.text()).toBe(true);
  state = await stateOf(request, project.id);
  const spent = state.cost.spentUsd;

  await openDeliver(page, project.url);
  const first = page.waitForEvent("download");
  await (await zipControl(page, DOWNLOAD)).click();
  const all = await savedZip(first);

  expect(all.name, "saved as a zip").toMatch(/\.zip$/i);
  fromTheServer(all.url, project.id);
  const files = images(all.entries).map((entry) => entry.name);
  expect(files, "one file per view").toHaveLength(2);
  expect(files[0], "from above comes first, as in the shot list").toMatch(/from-above/);
  expect(files[1]).toMatch(/street-side/);
  const notes = all.entries.filter((entry) => /\.txt$/i.test(entry.name));
  expect(notes, "one notes file").toHaveLength(1);
  const text = notes[0]!.data.toString("utf8");
  for (const view of state.views) expect(text, "the notes file lists every view").toContain(view.name);

  await row(page, STREET).getByRole("checkbox").uncheck();
  const second = page.waitForEvent("download");
  await (await zipControl(page, DOWNLOAD)).click();
  const ticked = images((await savedZip(second)).entries).map((entry) => entry.name);
  expect(ticked, "only the ticked view").toHaveLength(1);
  expect(ticked[0]).toMatch(/from-above/);

  const after = await stateOf(request, project.id);
  expect(upscales(after), "no 4K version was made").toBe(0);
  expect(after.cost.spentUsd, "nothing was charged").toBeCloseTo(spent, 6);
});

// =============================================================================================
// Criteria: the 4K option states count and total price before anything is charged; cancelling
// charges nothing. Views that already have a 4K version are not charged again.
// =============================================================================================

test("download all in 4K: states how many 4K versions are new and their total price; cancelling makes nothing; yes makes only the missing ones and saves the zip", async ({ page, request }) => {
  const project = await seed(request, "Download all in 4K", true);
  let state = await stateOf(request, project.id);
  const made = await request.post(`/api/projects/${project.id}/renders`, { data: { render: chosenOf(state, viewNamed(state, STREET))!.relPath } });
  expect(made.ok(), await made.text()).toBe(true); // street side already has its 4K version
  state = await stateOf(request, project.id);
  expect(upscales(state)).toBe(1);
  const spent = state.cost.spentUsd;

  await openDeliver(page, project.url);
  await expect(row(page, GARDEN)).toBeVisible();
  await (await zipControl(page, DOWNLOAD_4K)).click();
  await expect(question(page), "a question first").toBeVisible();
  await expect(question(page), "it states the two new 4K versions").toContainText(/\b2\b/);
  await expect(question(page), "it states their total price").toContainText(`$${(2 * PRICE_4K_USD).toFixed(2)}`);
  await page.waitForTimeout(800);
  expect(upscales(await stateOf(request, project.id)), "nothing is made while the question is open").toBe(1);

  await page.keyboard.press("Escape");
  await expect(question(page)).toHaveCount(0);
  await page.waitForTimeout(800);
  const cancelled = await stateOf(request, project.id);
  expect(upscales(cancelled), "cancelling made nothing").toBe(1);
  expect(cancelled.cost.spentUsd, "cancelling charged nothing").toBeCloseTo(spent, 6);

  await (await zipControl(page, DOWNLOAD_4K)).click();
  const download = page.waitForEvent("download", { timeout: 90_000 });
  await question(page).getByRole("button", { name: /download|4k|yes/i }).first().click();
  const zip = await savedZip(download);
  fromTheServer(zip.url, project.id);
  expect(zip.url.searchParams.get("size"), "the 4K zip").toBe("4k");

  const files = images(zip.entries);
  expect(files, "one 4K file per view").toHaveLength(3);
  for (const file of files) {
    const size = pngSize(file.data);
    expect(Math.max(size.width, size.height), `${file.name} is ${size.width} x ${size.height}`).toBeGreaterThanOrEqual(5000);
  }
  const after = await stateOf(request, project.id);
  expect(upscales(after), "two new 4K versions; street side's was not made again").toBe(3);
  expect(after.cost.spentUsd - spent, "two 4K versions were charged").toBeCloseTo(2 * PRICE_4K_USD, 6);
});

// =============================================================================================
// Criterion: the 4K option states count and total price before anything is charged. What the
// page states is what the server makes: a 4K file gone from the disk is new again, so the page asks
// for it and the download goes through, instead of a yes to nothing that the server refuses.
// =============================================================================================

test("download all in 4K: when a 4K file is gone from the disk, the question states it as new, and yes makes it with one charge and saves the zip", async ({ page, request }) => {
  const project = await seed(request, "Download all, a 4K file gone", false);
  let state = await stateOf(request, project.id);
  for (const name of [STREET, ABOVE]) {
    const made = await request.post(`/api/projects/${project.id}/renders`, { data: { render: chosenOf(state, viewNamed(state, name))!.relPath } });
    expect(made.ok(), await made.text()).toBe(true);
  }
  state = await stateOf(request, project.id);
  const hires = chosenOf(state, viewNamed(state, STREET))!.meta.hires as { relPath?: string } | undefined;
  expect(hires?.relPath, "street side has its 4K file").toBeTruthy();
  rmSync(join(process.env.RENDERISM_E2E_DIR ?? "", "data", "projects", project.id, hires!.relPath!));
  const spent = state.cost.spentUsd;
  expect(upscales(state)).toBe(2);

  await openDeliver(page, project.url);
  await (await zipControl(page, DOWNLOAD_4K)).click();
  await expect(question(page), "a question first: one 4K version is to be made again").toBeVisible();
  await expect(question(page), "it states the one new 4K version").toContainText(/\b1\b/);
  await expect(question(page), "it states its price").toContainText(`$${PRICE_4K_USD.toFixed(2)}`);
  expect(upscales(await stateOf(request, project.id)), "nothing is made while the question is open").toBe(2);

  const download = page.waitForEvent("download", { timeout: 90_000 });
  await question(page).getByRole("button", { name: /download|4k|yes/i }).first().click();
  const zip = await savedZip(download);
  fromTheServer(zip.url, project.id);
  expect(images(zip.entries), "both 4K files").toHaveLength(2);
  const after = await stateOf(request, project.id);
  expect(upscales(after), "street side's 4K file was made again, from above's was not").toBe(3);
  expect(after.cost.spentUsd - spent, "one charge").toBeCloseTo(PRICE_4K_USD, 6);
});
