// Issue #88 (W20 · A refused download link says why). Deliver's two zip downloads are saved by the
// browser straight from GET /api/projects/<id>/download (issue #44, e2e/download-all.spec.ts). When
// the server refuses one (409 with { error } in a sentence, because a file it would zip has gone
// from the disk), the page says so and the browser saves nothing: no error text saved as a file,
// no failed download.
//
// What these tests expect of the page:
// - The sentence the page shows is the server's refusal: the `error` of the 409 the same download
//   gets, which says what happened and what to do. The test asks the server for it itself, after
//   the page has, and looks for it on the page (as a part of the page's text; the page may put
//   words before or after it).
// - No download starts in the browser for a refused zip (Playwright sees no "download" event).
// How and where the sentence is shown is reviewed in the running app.
//
// The successful downloads, saved straight from the route as a link does, stay as
// e2e/download-all.spec.ts specifies them.
import { rmSync } from "node:fs";
import { join } from "node:path";
import type { APIRequestContext, Download, Locator, Page } from "@playwright/test";
import { expect, seedProject, test } from "./support/harness.ts";

type StateView = { id: string; relPath: string; name: string };
type StateArtifact = { kind: string; relPath: string; createdAt: number; meta: Record<string, unknown> };
type ProjectState = { views: StateView[]; artifacts: StateArtifact[] };

const STREET = /street.side/i;
const ABOVE = /from.above/i;
const DOWNLOAD = /download(?!.*4k)/i;
const DOWNLOAD_4K = /download.*4k/i;

// The refused download is a request the page may make itself (Chromium logs its 409), and a file
// gone from the disk may leave a thumbnail or file request answering 404. One pattern, because
// Playwright reads an option given as a two-element array as [value, options].
test.use({
  allowedConsoleErrors: [
    /^console: Failed to load resource: the server responded with a status of (409\b.*\/api\/projects\/[^/]+\/download|404\b.*\/(thumbs|files)\/)/,
  ],
});

const canvas = (page: Page) => page.getByRole("main");
const control = (scope: Locator | Page, name: RegExp) => scope.getByRole("link", { name }).or(scope.getByRole("button", { name }));
const question = (page: Page) => page.getByRole("dialog").or(page.getByRole("alertdialog"));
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
const projectFile = (projectId: string, relPath: string) => join(process.env.RENDERISM_E2E_DIR ?? "", "data", "projects", projectId, relPath);

/** The sample building rendered by the scripted agent, both views approved so Deliver lists them. */
async function seed(request: APIRequestContext, title: string) {
  const project = await seedProject(request, { title, views: ["street-side.jpg", "from-above.jpg"], renders: true });
  const state = await stateOf(request, project.id);
  for (const view of state.views) {
    const chosen = chosenOf(state, view)!;
    const approved = await request.patch(`/api/views/${view.id}`, { data: { review: "approved", render: chosen.relPath } });
    expect(approved.ok(), await approved.text()).toBe(true);
  }
  return project;
}

/** Every download the browser starts on this page, from now on. */
function downloadsOf(page: Page): Download[] {
  const started: Download[] = [];
  page.on("download", (download) => started.push(download));
  return started;
}

/** The refusal the server gives this download now: its status and its sentence. */
async function refusalOf(request: APIRequestContext, projectId: string, query: string) {
  const response = await request.get(`/api/projects/${projectId}/download${query}`);
  const body = (await response.json().catch(() => ({}))) as { error?: string };
  return { status: response.status(), error: body.error ?? "" };
}

// =============================================================================================
// Criterion: a 4K zip asked for after one of its 4K files has gone from the disk gives a sentence
// on the page and saves no file.
// =============================================================================================

test("refused download: a 4K zip asked for after one of its 4K files has gone from the disk gives a sentence on the page and saves no file", async ({ page, request }) => {
  const project = await seed(request, "Refused 4K download");
  let state = await stateOf(request, project.id);
  // Street side has its 4K version; from above has none yet, so the page asks before making it.
  const made = await request.post(`/api/projects/${project.id}/renders`, { data: { render: chosenOf(state, viewNamed(state, STREET))!.relPath } });
  expect(made.ok(), await made.text()).toBe(true);
  state = await stateOf(request, project.id);
  const hires = chosenOf(state, viewNamed(state, STREET))!.meta.hires as { relPath?: string } | undefined;
  expect(hires?.relPath, "street side has its 4K file").toBeTruthy();

  // Between the yes and the download: once the missing 4K version is made, street side's 4K file
  // is deleted (as by another tab or by hand), before the page asks for the zip.
  await page.route(`**/api/projects/${project.id}/download`, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const response = await route.fetch();
    rmSync(projectFile(project.id, hires!.relPath!));
    await route.fulfill({ response });
  });

  await page.goto(`${project.url}?phase=deliver`);
  await expect(row(page, STREET)).toBeVisible();
  await expect(row(page, ABOVE)).toBeVisible();
  const downloads = downloadsOf(page);
  await (await zipControl(page, DOWNLOAD_4K)).click();
  await expect(question(page), "a question first: from above's 4K version is new").toBeVisible();
  const made4k = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === `/api/projects/${project.id}/download`, { timeout: 90_000 });
  await question(page).getByRole("button", { name: /download|4k|yes/i }).first().click();
  expect((await made4k).ok(), "from above's 4K version was made after the yes").toBe(true);

  const refusal = await refusalOf(request, project.id, "?size=4k");
  expect(refusal.status, "the server refuses the 4K zip").toBe(409);
  expect(refusal.error, "with a sentence").not.toBe("");
  await expect(page.getByText(refusal.error).first(), "the page says why, in the server's sentence").toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  expect(downloads.map((download) => download.suggestedFilename()), "no file was saved, and no failed download was started").toEqual([]);
});

// =============================================================================================
// Criterion: the same holds for the working-size zip when a chosen render's file has gone.
// =============================================================================================

test("refused download: the working-size zip asked for when a chosen render's file has gone gives a sentence on the page and saves no file", async ({ page, request }) => {
  const project = await seed(request, "Refused working-size download");
  const state = await stateOf(request, project.id);
  const chosen = chosenOf(state, viewNamed(state, STREET))!;

  await page.goto(`${project.url}?phase=deliver`);
  await expect(row(page, STREET)).toBeVisible();
  await expect(row(page, ABOVE)).toBeVisible();
  // Street side's chosen render goes from the disk while the page is open.
  rmSync(projectFile(project.id, chosen.relPath));
  const refusal = await refusalOf(request, project.id, "");
  expect(refusal.status, "the server refuses the working-size zip").toBe(409);
  expect(refusal.error, "with a sentence").not.toBe("");

  const downloads = downloadsOf(page);
  await (await zipControl(page, DOWNLOAD)).click();
  await expect(page.getByText(refusal.error).first(), "the page says why, in the server's sentence").toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  expect(downloads.map((download) => download.suggestedFilename()), "no file was saved, and no failed download was started").toEqual([]);
});
