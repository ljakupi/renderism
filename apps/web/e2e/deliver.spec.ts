// Issue #61: Deliver, each view's chosen render and its downloads.
//
// One browser test per flow an architect goes through in Deliver. They find things by role and
// name, act, and check what happened: the address, the file the browser saves (its name, its
// format, its size in pixels, which version it is), what the server stored (the project's spend,
// the 4K jobs), and which requests the page made. How Deliver looks (the table, its columns, the
// card, the marks, the wording of labels, the layout at 1280 and 1024 px) is not tested here: it is
// reviewed in the running app (.claude/rules/testing.md, "Tests cover what the app does, not how
// it looks").
//
// What these tests find in the page (the canvas is the page's main region):
// - Each view is an entry of its own: a table row (the design notes ask for a table) or a list
//   item, holding the view's name as text. A view with a render has a "Download" control (a link
//   or button whose name says download and not 4K) and a "Download 4K" control (name says download
//   and 4K). A view without a render has neither, and has an "Open in Render" control.
// - Clicking the view's name in an entry selects that view: the address holds view=<its id>.
// - The rail (the page's toolbar) has a Download tool that saves the selected row's file
//   (lib/phases.ts, test/deliver.test.ts).
// - Downloads are saved under the names of downloadNames() (lib/deliver.ts): "street-side-v1.jpg"
//   for the stand-in agent's render of street-side.jpg (it labels a render with the file's name).
//
// The image model is the stand-in (RENDERISM_STUB_IMAGE_MODEL): a 4K file is free and immediate
// here, and the project is still charged the estimate for it ($0.11), as for a real one, which is
// what "the ledger shows one charge" is read from (the project's spend). To make a 4K request fail,
// the render's working-size file is replaced by a broken PNG whose header still reads: the
// stand-in fails while decoding it, before any charge, as the real image model fails on a picture
// it cannot use.
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { APIRequestContext, Download, Locator, Page } from "@playwright/test";
import { expect, sampleViewPath, seedProject, test } from "./support/harness.ts";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
// sharp is a dependency of @renderism/render; the web app does not depend on it directly.
const sharp: any = createRequire(join(repoRoot, "packages/render/package.json"))("sharp");
/** The shell's tools (lib/phases.ts), loaded per test so a missing export fails the test, not the file. */
const phases = () => import("../lib/phases.ts");

type StateInput = { id: string; kind: string; filename: string; relPath: string };
type StateArtifact = { id: string; kind: string; relPath: string; label: string; meta: Record<string, unknown>; createdAt: number };
type StateJob = { id: string; type: string; status: string };
type ProjectState = { inputs: StateInput[]; artifacts: StateArtifact[]; jobs: StateJob[]; cost: { spentUsd: number }; agent: { running: boolean } };

const STREET_BYTES = readFileSync(sampleViewPath("street-side.jpg"));
const ABOVE_BYTES = readFileSync(sampleViewPath("from-above.jpg"));
const STREET = /street.side/i;
const ABOVE = /from.above/i;
const GARDEN = /garden.side/i;
/** What the stand-in charges for one 4K file: ESTIMATED_PRICE_USD["4K"] in packages/render. */
const PRICE_4K_USD = 0.11;
const PRICE_4K = "$0.11";
/** The server writes a render's 4K file next to it as <name>.4k.png. */
const FOUR_K_FILE = /\.4k\./i;
const DOWNLOAD = /download(?!.*4k)/i;
const DOWNLOAD_4K = /download.*4k/i;
const OPEN_IN_RENDER = /open in render/i;

const projectFolder = (projectId: string) => join(process.env.RENDERISM_E2E_DIR ?? "", "data", "projects", projectId);
/** A file's path without its extension: what the addresses of it and of its copies contain. */
const stem = (relPath: string) => relPath.replace(/\.[^./]+$/, "");
const inAddress = (view: StateInput) => new RegExp(`[?&]view=${view.id}(&|$)`);

// ---------------------------------------------------------------------------------------------
// Locators
// ---------------------------------------------------------------------------------------------

const canvas = (page: Page) => page.getByRole("main");
const control = (scope: Locator | Page, name: RegExp) => scope.getByRole("link", { name }).or(scope.getByRole("button", { name }));
/** The entries of the canvas (rows of the list, or items) that name the view. */
const entries = (page: Page, name: RegExp) => canvas(page).getByRole("row").or(canvas(page).getByRole("listitem")).filter({ hasText: name });
/** The view's row with a render: the entry that has a working-size Download. */
const renderRows = (page: Page, name: RegExp) => entries(page, name).filter({ has: control(page, DOWNLOAD) });
const renderRow = (page: Page, name: RegExp) => renderRows(page, name).first();
const railTool = (page: Page, name: RegExp) => page.getByRole("toolbar").getByRole("button", { name });

// ---------------------------------------------------------------------------------------------
// Seeding, through the app's own API
// ---------------------------------------------------------------------------------------------

async function upload(request: APIRequestContext, projectId: string, name: string, buffer: Buffer): Promise<StateInput> {
  const response = await request.post(`/api/projects/${projectId}/inputs`, { multipart: { file: { name, mimeType: "image/jpeg", buffer }, kind: "snapshot" } });
  expect(response.status(), await response.text()).toBe(201);
  return ((await response.json()) as { inputs: StateInput[] }).inputs[0]!;
}
async function stateOf(request: APIRequestContext, projectId: string): Promise<ProjectState> {
  return (await (await request.get(`/api/projects/${projectId}/state`)).json()) as ProjectState;
}
const rendersOf = (state: ProjectState, view: StateInput) =>
  state.artifacts.filter((a) => a.kind === "render" && a.meta.source === view.relPath).sort((a, b) => a.createdAt - b.createdAt);
const upscales = (state: ProjectState) => state.jobs.filter((job) => job.type === "render.upscale" && job.status === "succeeded").length;

async function agentIdle(request: APIRequestContext, projectId: string, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const state = await stateOf(request, projectId);
    if (!state.agent.running) return state;
    if (Date.now() > deadline) throw new Error(`the stand-in agent did not finish within ${timeoutMs / 1000} s`);
    await new Promise((done) => setTimeout(done, 250));
  }
}
/** Ask the stand-in agent to render every view once more, and wait until the project holds `renders` renders. */
async function renderAll(request: APIRequestContext, projectId: string, renders: number) {
  const chat = await request.post(`/api/projects/${projectId}/chat`, { data: { text: "Make photoreal renders of my uploaded views." } });
  expect(chat.status(), await chat.text()).toBe(202);
  const state = await agentIdle(request, projectId);
  expect(state.artifacts.filter((a) => a.kind === "render").length, "renders in the project when the stand-in agent finished").toBe(renders);
  return state;
}
/** A project with the given sample-building views, each rendered `versions` times by the stand-in agent. */
async function seed(request: APIRequestContext, title: string, views: [string, Buffer][], versions: number) {
  const project = await seedProject(request, { title });
  const inputs: StateInput[] = [];
  for (const [name, bytes] of views) inputs.push(await upload(request, project.id, name, bytes));
  let state = await stateOf(request, project.id);
  for (let round = 1; round <= versions; round++) state = await renderAll(request, project.id, views.length * round);
  // Issue #41: "Download 4K" asks first on a view that is not approved. These tests are about the
  // downloads themselves, so every rendered view is approved (e2e/review-state.spec.ts has the question).
  await approveRendered(request, project.id);
  return { project, inputs, state };
}
/** Approve every view that has a render, as "Approve" does: naming its chosen render (marked final, else the newest). */
async function approveRendered(request: APIRequestContext, projectId: string) {
  const { views, artifacts } = (await (await request.get(`/api/projects/${projectId}/state`)).json()) as { views: { id: string; relPath: string }[]; artifacts: StateArtifact[] };
  for (const view of views) {
    const renders = artifacts.filter((a) => a.kind === "render" && a.meta.source === view.relPath).sort((a, b) => a.createdAt - b.createdAt);
    const chosen = renders.find((a) => a.meta.final) ?? renders.at(-1);
    if (!chosen) continue;
    const approved = await request.patch(`/api/views/${view.id}`, { data: { review: "approved", render: chosen.relPath } });
    expect(approved.ok(), await approved.text()).toBe(true);
  }
}
async function choose(request: APIRequestContext, projectId: string, render: StateArtifact) {
  const chosen = await request.patch(`/api/projects/${projectId}/renders`, { data: { render: render.relPath } });
  expect(chosen.ok(), await chosen.text()).toBe(true);
}
/** Make the 4K file of a render, as "Download 4K" does (free here: the image model is the stand-in). */
async function make4k(request: APIRequestContext, projectId: string, render: StateArtifact) {
  const made = await request.post(`/api/projects/${projectId}/renders`, { data: { render: render.relPath } });
  expect(made.ok(), await made.text()).toBe(true);
}
/** Give a render's files (working size and browser copy) one flat colour, so a saved file shows which version it is. */
async function paint(projectId: string, render: StateArtifact, color: string) {
  const size = { width: Number(render.meta.width), height: Number(render.meta.height) };
  const flat = () => sharp({ create: { ...size, channels: 3, background: color } });
  writeFileSync(join(projectFolder(projectId), render.relPath), await flat().png().toBuffer());
  if (typeof render.meta.web === "string") writeFileSync(join(projectFolder(projectId), render.meta.web), await flat().jpeg({ quality: 95 }).toBuffer());
}

// ---------------------------------------------------------------------------------------------
// Page helpers
// ---------------------------------------------------------------------------------------------

/** Counts the EventSources the page creates, so a test can wait until the page is live. */
async function trackEventStreams(page: Page) {
  await page.addInitScript(() => {
    const Original = window.EventSource;
    const sources: EventSource[] = [];
    (window as unknown as { __eventSources: EventSource[] }).__eventSources = sources;
    window.EventSource = class extends Original {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(url, init);
        sources.push(this);
      }
    } as typeof EventSource;
  });
}
/** Open Deliver and wait until the page has hydrated and its event stream is connected. */
async function openDeliver(page: Page, url: string, query = "") {
  await trackEventStreams(page);
  await page.goto(`${url}?phase=deliver${query}`);
  await expect(page).toHaveURL(/[?&]phase=deliver(&|$)/);
  await expect
    .poll(() => page.evaluate(() => ((window as unknown as { __eventSources?: EventSource[] }).__eventSources ?? []).filter((s) => s.readyState === EventSource.OPEN).length), {
      message: "the project's event stream is open",
      timeout: 60_000,
    })
    .toBe(1);
  await page.waitForTimeout(300);
}
type Sent = { method: string; url: string };
/** Every request the page makes from now on, with its address decoded. */
function requestLog(page: Page): Sent[] {
  const log: Sent[] = [];
  page.on("request", (sent) => log.push({ method: sent.method(), url: decodeURIComponent(sent.url()) }));
  return log;
}
const fourKRequests = (log: Sent[], projectId: string) => ({
  files: log.filter((sent) => FOUR_K_FILE.test(sent.url)).map((sent) => sent.url),
  made: log.filter((sent) => sent.method !== "GET" && sent.url.includes(`/api/projects/${projectId}/renders`)).map((sent) => `${sent.method} ${sent.url}`),
});
/** What a saved file is: its name, format and size in pixels, and its average colour. */
async function saved(download: Download) {
  const path = await download.path();
  const image = sharp(readFileSync(path));
  const meta = await image.metadata();
  const stats = await image.stats();
  const [r, g, b] = stats.channels.map((channel: { mean: number }) => channel.mean);
  return { name: download.suggestedFilename(), format: meta.format as string, width: meta.width as number, height: meta.height as number, rgb: [r, g, b] as number[] };
}
/** A size in pixels as the page may write it ("1426 × 713", "1,426 x 713"). */
function sizePattern(width: number, height: number) {
  const figure = (n: number) => String(n).replace(/(\d)(?=(\d{3})+$)/g, "$1[,.\\u202f\\u00a0 ]?");
  return new RegExp(`${figure(width)}\\s*[×x]\\s*${figure(height)}`);
}
/** The whole numbers a row shows, apart from its size in pixels ("Version 2 of 3" gives 2 and 3; "v2" gives 2). */
async function numbersIn(row: Locator, size: RegExp) {
  const text = (await row.innerText()).replace(size, " ");
  return text.split(/[^0-9A-Za-z]+/).map((token) => token.replace(/^v(?=\d)/i, "")).filter((token) => /^\d+$/.test(token));
}
/** Sentences a text holds: a capital, words, and a full stop or the like. */
const sentences = (text: string) => text.match(/[A-Z][^.!?\n]{8,}[.!?]/g) ?? [];
/** Put a mark on the window; it is gone if the page was loaded again. */
const markPage = (page: Page) => page.evaluate(() => ((window as unknown as { __deliverMark?: boolean }).__deliverMark = true));
const stillMarked = (page: Page) => page.evaluate(() => (window as unknown as { __deliverMark?: boolean }).__deliverMark === true);
/** Press Tab until the target has the focus. */
async function tabTo(page: Page, target: Locator, what: string) {
  for (let i = 0; i < 200; i++) {
    await page.keyboard.press("Tab");
    if (await target.evaluate((element) => element === document.activeElement).catch(() => false)) return;
  }
  throw new Error(`${what} is not reached with the Tab key`);
}

// =============================================================================================
// Criterion: on the seeded sample building the list has one row per view with a render, showing
// the chosen version's number and size; a view without a render is under "Not rendered yet" with
// a working "Open in Render".
// =============================================================================================

test('rows: one row per view with a render, with its chosen version\'s number and size; a view without a render has no download and its "Open in Render" opens it in One view', async ({ page, request }) => {
  const { project, inputs, state } = await seed(request, "Deliver rows", [["street-side.jpg", STREET_BYTES], ["from-above.jpg", ABOVE_BYTES]], 2);
  const [street, above] = inputs as [StateInput, StateInput];
  const [streetFirst] = rendersOf(state, street);
  const aboveSecond = rendersOf(state, above)[1]!;
  await choose(request, project.id, streetFirst!); // street side: the first of two, not the newest
  const garden = await upload(request, project.id, "garden-side.jpg", STREET_BYTES); // no render

  await openDeliver(page, project.url);

  await expect(renderRows(page, STREET), "street side has one row with its render").toHaveCount(1);
  await expect(renderRows(page, ABOVE), "from above has one row with its render").toHaveCount(1);
  await expect(renderRows(page, GARDEN), "garden side has no render, so no row with a download").toHaveCount(0);

  const streetSize = sizePattern(Number(streetFirst!.meta.width), Number(streetFirst!.meta.height));
  await expect(renderRow(page, STREET), "street side's row shows the working size in pixels").toContainText(streetSize);
  expect(await numbersIn(renderRow(page, STREET), streetSize), "street side's row shows version 1, the chosen one").toContain("1");
  const aboveSize = sizePattern(Number(aboveSecond.meta.width), Number(aboveSecond.meta.height));
  await expect(renderRow(page, ABOVE), "from above's row shows the working size in pixels").toContainText(aboveSize);
  expect(await numbersIn(renderRow(page, ABOVE), aboveSize), "from above's row shows version 2, the chosen (newest) one").toContain("2");

  const gardenEntry = entries(page, GARDEN).first();
  await expect(gardenEntry, "the view without a render is listed").toBeVisible();
  await expect(control(gardenEntry, /download/i), "the view without a render offers no download").toHaveCount(0);
  await control(gardenEntry, OPEN_IN_RENDER).first().click();
  await expect(page).toHaveURL(/[?&]phase=render(&|$)/);
  await expect(page).toHaveURL(inAddress(garden));
  await expect(page).toHaveURL(/[?&]show=one(&|$)/);
  await expect(canvas(page).getByRole("heading", { name: GARDEN }).first(), "One view names the view").toBeVisible();
  await expect(page.getByRole("dialog"), "nothing opens in a dialog").toHaveCount(0);
});

// =============================================================================================
// Criterion: "Download" gives the working-size file under the readable name, and makes no request
// for a 4K file.
// =============================================================================================

test('download: "Download" saves the chosen version at working size as a JPEG named after the view and version, and asks for no 4K file', async ({ page, request }) => {
  const { project, inputs, state } = await seed(request, "Deliver download", [["street-side.jpg", STREET_BYTES]], 2);
  const [first, second] = rendersOf(state, inputs[0]!) as [StateArtifact, StateArtifact];
  await choose(request, project.id, first);
  await paint(project.id, first, "#d01010"); // the chosen version is red
  await paint(project.id, second, "#1010d0"); // the newest is blue
  const spent = (await stateOf(request, project.id)).cost.spentUsd;

  const log = requestLog(page);
  await openDeliver(page, project.url);
  const download = page.waitForEvent("download");
  await control(renderRow(page, STREET), DOWNLOAD).first().click();
  const file = await saved(await download);

  expect(file.name, "the readable name of the chosen version").toBe("street-side-v1.jpg");
  expect(file.format, "the file is what its name says").toBe("jpeg");
  expect({ width: file.width, height: file.height }, "the working size").toEqual({ width: Number(first.meta.width), height: Number(first.meta.height) });
  const [r, , b] = file.rgb as [number, number, number];
  expect(r > 150 && b < 90, `the chosen version (red), not the newest (blue): mean colour ${file.rgb.map(Math.round).join(", ")}`).toBe(true);

  await page.waitForTimeout(500);
  expect(fourKRequests(log, project.id), "requests for or of a 4K file").toEqual({ files: [], made: [] });
  const after = await stateOf(request, project.id);
  expect(upscales(after), "no 4K file was made").toBe(0);
  expect(after.cost.spentUsd, "nothing was charged").toBeCloseTo(spent, 6);
});

// =============================================================================================
// Criterion: "Download 4K" on a row without a 4K file states the price before the click; after it
// the row shows "4K ready" without a reload and a second download makes no new 4K file (ledger
// shows one charge; image model stubbed). Scope and worst case: while a 4K file is being made the
// rest of the page stays usable; two 4K files requested one after the other.
// =============================================================================================

test('4K: "Download 4K" states its price, then saves the 4K file under a readable name and the row shows "4K ready" without a reload; a second download charges nothing; while one is made, the other row can be downloaded and its 4K requested', async ({ page, request }) => {
  const { project, inputs, state } = await seed(request, "Deliver 4K", [["street-side.jpg", STREET_BYTES], ["from-above.jpg", ABOVE_BYTES]], 1);
  const [street, above] = inputs as [StateInput, StateInput];
  const streetRender = rendersOf(state, street)[0]!;
  const spent = state.cost.spentUsd;

  // Hold the request that makes street side's 4K file until the test lets it go.
  let release!: () => void;
  const released = new Promise<void>((done) => (release = done));
  let held!: () => void;
  const arrived = new Promise<void>((done) => (held = done));
  await page.route(`**/api/projects/${project.id}/renders`, async (route) => {
    const sent = route.request();
    if (sent.method() === "POST" && String(sent.postData() ?? "").includes(streetRender.relPath)) {
      held();
      await released;
    }
    await route.continue();
  });
  const downloads: Download[] = [];
  page.on("download", (download) => downloads.push(download));

  await openDeliver(page, project.url);
  await markPage(page);
  await expect(renderRow(page, STREET), "street side's row states the price of a 4K file before the click").toContainText(PRICE_4K);
  await expect(renderRow(page, ABOVE), "from above's row states the price of a 4K file before the click").toContainText(PRICE_4K);
  await expect(renderRow(page, STREET)).not.toContainText(/4K ready/i);

  await control(renderRow(page, STREET), DOWNLOAD_4K).first().click();
  await arrived;

  // While street side's 4K file is being made, the rest of the page stays usable.
  const working = page.waitForEvent("download");
  await control(renderRow(page, ABOVE), DOWNLOAD).first().click();
  expect((await working).suggestedFilename(), "from above's working-size file, while street side's 4K file is made").toBe("from-above-v1.jpg");
  await control(renderRow(page, ABOVE), DOWNLOAD_4K).first().click();
  await expect(renderRow(page, ABOVE), "from above's 4K file is made while street side's still is").toContainText(/4K ready/i);
  await expect(renderRow(page, STREET), "street side's 4K file is not ready while its request is held").not.toContainText(/4K ready/i);

  release();
  await expect(renderRow(page, STREET), "street side's row shows the 4K file is ready").toContainText(/4K ready/i);
  for (const name of [STREET, ABOVE]) await expect(renderRow(page, name), "with a 4K file, no price is stated").not.toContainText(PRICE_4K);
  expect(await stillMarked(page), "the page was not loaded again").toBe(true);

  // Each "Download 4K" saved its 4K file, named after the view and version.
  const after = await stateOf(request, project.id);
  await expect.poll(() => downloads.length, { message: "the working-size file and two 4K files were saved" }).toBe(3);
  for (const [view, pattern] of [[street, /^street-side-v1\b.*4k.*\.(png|jpe?g)$/i], [above, /^from-above-v1\b.*4k.*\.(png|jpe?g)$/i]] as const) {
    const hires = rendersOf(after, view)[0]!.meta.hires as { width: number; height: number } | undefined;
    expect(hires, `${view.filename} has its 4K file`).toBeTruthy();
    const download = downloads.find((candidate) => pattern.test(candidate.suggestedFilename()));
    expect(download, `a file named like ${pattern} among ${downloads.map((d) => d.suggestedFilename()).join(", ")}`).toBeTruthy();
    const file = await saved(download!);
    expect(file.name, `the name says what the file is (${file.format})`).toMatch(file.format === "png" ? /\.png$/i : /\.jpe?g$/i);
    expect({ width: file.width, height: file.height }, `${file.name} is the 4K file`).toEqual({ width: hires!.width, height: hires!.height });
  }
  expect(upscales(after), "two 4K files were made").toBe(2);
  expect(after.cost.spentUsd - spent, "one charge per 4K file").toBeCloseTo(2 * PRICE_4K_USD, 6);

  // A second download of a 4K file that exists makes no new one and charges nothing.
  const again = page.waitForEvent("download");
  await control(renderRow(page, STREET), DOWNLOAD_4K).first().click();
  const second = await saved(await again);
  expect(second.name).toMatch(/^street-side-v1\b.*4k/i);
  await page.waitForTimeout(500);
  const final = await stateOf(request, project.id);
  expect(upscales(final), "no new 4K file").toBe(2);
  expect(final.cost.spentUsd - spent, "still one charge per 4K file").toBeCloseTo(2 * PRICE_4K_USD, 6);
});

// =============================================================================================
// Criterion: opening Deliver, selecting rows and waiting make no request for a 4K file (network
// log in the test). Scope: choosing a row selects that view; the rail's download saves the
// selected row.
// =============================================================================================

test("select: choosing a row selects its view (the address holds it) and the rail's Download saves that row's working-size file; opening, selecting and waiting ask for no 4K file, also where one exists", async ({ page, request }) => {
  const { project, inputs, state } = await seed(request, "Deliver select", [["street-side.jpg", STREET_BYTES], ["from-above.jpg", ABOVE_BYTES]], 1);
  const [street, above] = inputs as [StateInput, StateInput];
  await make4k(request, project.id, rendersOf(state, street)[0]!); // street side already has its 4K file
  const before = await stateOf(request, project.id);

  const log = requestLog(page);
  await openDeliver(page, project.url);

  await renderRow(page, ABOVE).getByText(ABOVE).first().click();
  await expect(page, "choosing from above's row selects it").toHaveURL(inAddress(above));
  await expect(page).toHaveURL(/[?&]phase=deliver(&|$)/);
  const aboveFile = page.waitForEvent("download");
  await railTool(page, /^Download\b/).click();
  const aboveSaved = await saved(await aboveFile);
  expect(aboveSaved.name, "the rail saves the selected row's file").toBe("from-above-v1.jpg");

  await renderRow(page, STREET).getByText(STREET).first().click();
  await expect(page, "choosing street side's row selects it").toHaveURL(inAddress(street));
  await page.waitForTimeout(2_000);
  const streetFile = page.waitForEvent("download");
  await railTool(page, /^Download\b/).click();
  const streetSaved = await saved(await streetFile);
  expect(streetSaved.name, "the rail saves the selected row's working-size file, not its 4K file").toBe("street-side-v1.jpg");
  const streetRender = rendersOf(before, street)[0]!;
  expect(streetSaved.width, "working size").toBe(Number(streetRender.meta.width));

  await page.waitForTimeout(500);
  expect(fourKRequests(log, project.id), "requests for or of a 4K file").toEqual({ files: [], made: [] });
  const after = await stateOf(request, project.id);
  expect(upscales(after), "no 4K file was made").toBe(upscales(before));
  expect(after.cost.spentUsd, "nothing was charged").toBeCloseTo(before.cost.spentUsd, 6);
});

// =============================================================================================
// Criterion: a failed 4K request leaves the row as it was with a sentence on what happened, and
// the ledger shows no charge for it (image model stubbed to fail). Worst case: the row offers to
// try again, and nothing is charged twice.
// =============================================================================================

test.describe("a 4K request that fails", () => {
  // The failed request answers with an error status, which the browser logs; the issue calls for it.
  test.use({ allowedConsoleErrors: [/^console: Failed to load resource: the server responded with a status of [45]\d\d\b.*\/api\/projects\/[^/]+\/renders\)$/] });

  test("4K fails: the row stays as it was and says what happened in a sentence, nothing is charged; trying again once the cause is gone makes the file with one charge", async ({ page, request }) => {
    const { project, inputs, state } = await seed(request, "Deliver 4K fails", [["street-side.jpg", STREET_BYTES]], 1);
    const render = rendersOf(state, inputs[0]!)[0]!;
    const file = join(projectFolder(project.id), render.relPath);
    const original = readFileSync(file);
    // A PNG whose header reads but whose picture is cut off: the image model's stand-in fails on it.
    writeFileSync(file, original.subarray(0, Math.floor(original.length / 3)));
    const spent = state.cost.spentUsd;
    const downloads: Download[] = [];
    page.on("download", (download) => downloads.push(download));

    await openDeliver(page, project.url);
    await expect(renderRow(page, STREET)).toContainText(PRICE_4K);
    const before = await renderRow(page, STREET).innerText();

    const answered = page.waitForResponse((response) => response.request().method() === "POST" && response.url().includes(`/api/projects/${project.id}/renders`));
    await control(renderRow(page, STREET), DOWNLOAD_4K).first().click();
    expect((await answered).ok(), "the 4K request failed").toBe(false);

    await expect.poll(async () => sentences(await renderRow(page, STREET).innerText()).filter((s) => !before.includes(s)), { message: "the row says what happened, in a sentence" }).not.toEqual([]);
    await expect(renderRow(page, STREET), "the row still offers the 4K file at its price").toContainText(PRICE_4K);
    await expect(renderRow(page, STREET)).not.toContainText(/4K ready/i);
    await expect(canvas(page), "the failure is not shown in the program's words").not.toContainText(/pngload|libspng|end of stream|renders\//i);
    expect(downloads.map((d) => d.suggestedFilename()), "nothing was saved").toEqual([]);
    const failed = await stateOf(request, project.id);
    expect(failed.cost.spentUsd, "the failed request was not charged").toBeCloseTo(spent, 6);
    expect(upscales(failed), "no 4K file was made").toBe(0);

    // The cause is gone; trying again from the row makes the file, charged once.
    writeFileSync(file, original);
    const saving = page.waitForEvent("download");
    await control(renderRow(page, STREET), /download.*4k|try again/i).first().click();
    expect((await saving).suggestedFilename()).toMatch(/^street-side-v1\b.*4k/i);
    await expect(renderRow(page, STREET)).toContainText(/4K ready/i);
    const after = await stateOf(request, project.id);
    expect(upscales(after), "one 4K file").toBe(1);
    expect(after.cost.spentUsd - spent, "one charge in all").toBeCloseTo(PRICE_4K_USD, 6);
  });

  // What happened is that the render's file could not be used: the row says so, and does not send
  // the architect to export and add their view again, which would not help.
  test("4K fails: what the row says is about the render, not a request to export the view again", async ({ page, request }) => {
    const { project, inputs, state } = await seed(request, "Deliver 4K fails, reason", [["street-side.jpg", STREET_BYTES]], 1);
    const render = rendersOf(state, inputs[0]!)[0]!;
    const file = join(projectFolder(project.id), render.relPath);
    const original = readFileSync(file);
    writeFileSync(file, original.subarray(0, Math.floor(original.length / 3)));

    await openDeliver(page, project.url);
    const before = await renderRow(page, STREET).innerText();
    const answered = page.waitForResponse((response) => response.request().method() === "POST" && response.url().includes(`/api/projects/${project.id}/renders`));
    await control(renderRow(page, STREET), DOWNLOAD_4K).first().click();
    expect((await answered).ok(), "the 4K request failed").toBe(false);

    const added = async () => sentences(await renderRow(page, STREET).innerText()).filter((s) => !before.includes(s));
    await expect.poll(added, { message: "the row says what happened, in a sentence" }).not.toEqual([]);
    const said = (await added()).join(" ");
    expect(said, "the reason is about the render").toMatch(/\brender/i);
    expect(said, "the reason does not ask for the view to be exported or added again").not.toMatch(/\bexport|\bin model\b|add (it|the view) again/i);
  });
});

// =============================================================================================
// Scope: a 4K file made during this visit counts as made at once. The reply to "Download 4K" says
// the file exists; the row shows it ready from then on, also when the project's live updates do
// not arrive, and a second download asks for nothing new.
// =============================================================================================

test("4K: once the reply says the 4K file exists the row shows it ready and keeps it so, even when the project's live updates do not arrive; a second download makes and charges nothing", async ({ page, request }) => {
  const { project, state } = await seed(request, "Deliver 4K without live updates", [["street-side.jpg", STREET_BYTES]], 1);
  const spent = state.cost.spentUsd;
  await openDeliver(page, project.url);
  // From here on the server's own update of the render never reaches the page.
  await page.evaluate(() => ((window as unknown as { __eventSources?: EventSource[] }).__eventSources ?? []).forEach((source) => source.close()));

  const first = page.waitForEvent("download");
  await control(renderRow(page, STREET), DOWNLOAD_4K).first().click();
  expect((await first).suggestedFilename()).toMatch(/^street-side-v1\b.*4k/i);
  await expect(renderRow(page, STREET), "the row shows the 4K file is ready").toContainText(/4K ready/i);
  await page.waitForTimeout(1_500);
  await expect(renderRow(page, STREET), "it stays ready").toContainText(/4K ready/i);
  await expect(renderRow(page, STREET), "and states no price").not.toContainText(PRICE_4K);

  const second = page.waitForEvent("download");
  await control(renderRow(page, STREET), DOWNLOAD_4K).first().click();
  expect((await second).suggestedFilename()).toMatch(/^street-side-v1\b.*4k/i);
  await page.waitForTimeout(500);
  const after = await stateOf(request, project.id);
  expect(upscales(after), "one 4K file").toBe(1);
  expect(after.cost.spentUsd - spent, "one charge").toBeCloseTo(PRICE_4K_USD, 6);
});

// =============================================================================================
// Scope: the rail's Download saves the selected row. A selected view without a render has no row,
// so the rail's Download and its key save nothing; once a view with a render is chosen, they do.
// =============================================================================================

test("select: with a view selected that has no render, the rail's Download and its key save nothing, while other views have renders; choosing a row with a render makes them save it", async ({ page, request }) => {
  const { project } = await seed(request, "Deliver select no render", [["street-side.jpg", STREET_BYTES]], 1);
  const garden = await upload(request, project.id, "garden-side.jpg", STREET_BYTES); // no render
  const download = (await phases()).phaseTools("deliver").find((tool) => /^download\b/i.test(tool.name));
  expect(download, "Deliver's rail has a Download tool").toBeTruthy();
  const downloads: Download[] = [];
  page.on("download", (saved) => downloads.push(saved));
  const log = requestLog(page);

  await openDeliver(page, project.url, `&view=${garden.id}`);
  await expect(page).toHaveURL(inAddress(garden));
  await railTool(page, /^Download\b/).click({ force: true });
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.type(download!.shortcut);
  await page.waitForTimeout(1_000);
  expect(downloads.map((saved) => saved.suggestedFilename()), "nothing was saved for a view without a render").toEqual([]);
  expect(fourKRequests(log, project.id), "requests for or of a 4K file").toEqual({ files: [], made: [] });

  await renderRow(page, STREET).getByText(STREET).first().click();
  await expect(page).toHaveURL(/[?&]view=/);
  await expect(page).not.toHaveURL(inAddress(garden));
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const saving = page.waitForEvent("download");
  await page.keyboard.type(download!.shortcut);
  expect((await saving).suggestedFilename(), "the key saves the chosen row").toBe("street-side-v1.jpg");
});

// =============================================================================================
// Criterion: with no renders the page shows what Deliver will hold and a way to Render, and no
// download control. (Regression guard: #56 built this empty phase.)
// =============================================================================================

test("empty (regression guard): with views but no renders, Deliver offers no download, the rail's Download key saves nothing, and its way to Render opens Render", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Deliver empty", views: ["street-side.jpg", "from-above.jpg"] });
  const downloads: Download[] = [];
  page.on("download", (download) => downloads.push(download));
  await openDeliver(page, project.url);

  await expect(control(canvas(page), /download/i), "no download control").toHaveCount(0);
  const download = (await phases()).phaseTools("deliver").find((tool) => /^download\b/i.test(tool.name));
  if (download) {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.type(download.shortcut);
  }
  await page.waitForTimeout(800);
  expect(downloads.map((d) => d.suggestedFilename()), "nothing was saved").toEqual([]);

  await control(canvas(page), /render/i).first().click();
  await expect(page).toHaveURL(/[?&]phase=render(&|$)/);
});

// =============================================================================================
// Criterion (the part that is behaviour): every action can be used from the keyboard. That nothing
// overlaps or is cut off at 1280 and 1024 px, and that the table reads well, is reviewed in the app.
// =============================================================================================

test("keyboard: Download, Download 4K and Open in Render are reached with Tab and work with Enter", async ({ page, request }) => {
  const { project } = await seed(request, "Deliver keyboard", [["street-side.jpg", STREET_BYTES]], 1);
  const garden = await upload(request, project.id, "garden-side.jpg", STREET_BYTES); // no render

  await openDeliver(page, project.url);

  await tabTo(page, control(renderRow(page, STREET), DOWNLOAD).first(), "street side's Download");
  const working = page.waitForEvent("download");
  await page.keyboard.press("Enter");
  expect((await working).suggestedFilename()).toBe("street-side-v1.jpg");

  await tabTo(page, control(renderRow(page, STREET), DOWNLOAD_4K).first(), "street side's Download 4K");
  const fourK = page.waitForEvent("download");
  await page.keyboard.press("Enter");
  expect((await fourK).suggestedFilename()).toMatch(/^street-side-v1\b.*4k/i);
  await expect(renderRow(page, STREET)).toContainText(/4K ready/i);

  await tabTo(page, control(entries(page, GARDEN).first(), OPEN_IN_RENDER).first(), "garden side's Open in Render");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(inAddress(garden));
  await expect(page).toHaveURL(/[?&]phase=render(&|$)/);
  await expect(page).toHaveURL(/[?&]show=one(&|$)/);
});
