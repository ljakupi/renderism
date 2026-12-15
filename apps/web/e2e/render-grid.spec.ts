// Issue #59: the Render phase opens on all views side by side, one tile per view, each tile saying
// where its view stands (Not rendered, Rendering, Failed, and since #41 To review, Approved, Needs
// changes instead of Rendered), with filters by state above the grid. The states and the filters
// are decided by lib/render-states.ts (unit tests in test/render-states.test.ts); these tests check
// that the flows work in the page.
//
// One browser test per flow (issue #82): they find things by role and name, act, and check what
// happened (the address, the file a tile shows or the browser saves, what the server stored). How
// the grid looks (sizes, positions, marks, the layout at a width, movement while loading) is
// reviewed in the running app (.claude/rules/testing.md, "Tests cover what the app does, not how it
// looks").
//
// What these tests find in the page:
// - the canvas is the page's main region, with the page title "Render" as a heading;
// - the grid is a list in the canvas whose accessible name contains "views"; each view of the
//   project is one of its list items, and the item's text holds the view's name;
// - a tile with a render shows the chosen version's image (an img named "Render: <name>") and
//   "Version n of m"; a tile being rendered shows "Rendering" and a progressbar; a failed tile shows
//   "Failed" and the reason in plain words; a tile without a render shows "Not rendered";
// - each tile has a link or a button whose accessible name holds the view's name; choosing it opens
//   the view (since #60 on the canvas, in One view) and selects it (?view=<id>);
// - the filters are buttons or links in the canvas named "<state> <count>" ("All 4", "To review 2",
//   "Not rendered 1"), and the choice is kept in the address;
// - the switch has "All views" and "One view";
// - the rail's Download tool saves the chosen version of the selected view (the view in the address).
import { createRequire } from "node:module";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { expect, sampleViewPath, seedProject, test, waitForRenders } from "./support/harness.ts";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
// sharp is a dependency of @renderism/render; the web app does not depend on it directly.
const sharp: any = createRequire(join(repoRoot, "packages/render/package.json"))("sharp");

/** The plain-words reasons of failures and the shell's tools (issue #56), loaded per test so a missing module fails the test, not the file. */
const phases = () => import("../lib/phases.ts");

type StateInput = { id: string; kind: string; filename: string; relPath: string };
type StateArtifact = { id: string; projectId: string; kind: string; relPath: string; label: string; meta: Record<string, unknown>; jobId: string | null; createdAt: number };
type StateJob = { id: string; type: string; status: string; error: string | null; payload: unknown; createdAt: number };
type ProjectState = { inputs: StateInput[]; artifacts: StateArtifact[]; jobs: StateJob[]; agent: { running: boolean } };

const STREET_BYTES = readFileSync(sampleViewPath("street-side.jpg"));
const ABOVE_BYTES = readFileSync(sampleViewPath("from-above.jpg"));
const STREET = /street.side/i;
const ABOVE = /from.above/i;
const BROKEN = /broken/i;
const GARDEN = /garden.side/i;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const version = (n: number, m: number) => new RegExp(`Version\\s+${n}\\s+of\\s+${m}\\b`);
const projectFolder = (projectId: string) => join(process.env.RENDERISM_E2E_DIR ?? "", "data", "projects", projectId);

const canvas = (page: Page) => page.getByRole("main");
const grid = (page: Page) => canvas(page).getByRole("list", { name: /\bviews\b/i });
const tiles = (page: Page) => grid(page).getByRole("listitem");
const tile = (page: Page, name: RegExp) => tiles(page).filter({ hasText: name });
const openControl = (scope: Locator, name: RegExp) => scope.getByRole("link", { name }).or(scope.getByRole("button", { name })).first();
const filterName = (label: string, count: number) => new RegExp(`^${escape(label)}\\b\\D*\\b${count}\\b`);
const filter = (page: Page, label: string, count: number) =>
  canvas(page).getByRole("button", { name: filterName(label, count) }).or(canvas(page).getByRole("link", { name: filterName(label, count) }));
const anyFilter = (page: Page, label: string) =>
  canvas(page).getByRole("button", { name: new RegExp(`^${escape(label)}\\b\\D*\\d`) }).or(canvas(page).getByRole("link", { name: new RegExp(`^${escape(label)}\\b\\D*\\d`) }));
const viewsPanel = (page: Page) => page.getByRole("region", { name: /^Views/ }).or(page.getByRole("complementary", { name: /^Views/ }));
/**
 * A view's own entry in the panel: a link or button named with the view's name, but not one of the
 * shot list's controls beside it (issue #39: "Rename …", "Move … down", "Leave out …", "Include …").
 */
const notAControl = (name: RegExp) => new RegExp(`^(?!.*\\b(?:rename|move|leave|exclude|include)\\b)(?=.*(?:${name.source}))`, name.flags.includes("i") ? name.flags : `${name.flags}i`);
const viewItem = (page: Page, name: RegExp) => viewsPanel(page).getByRole("link", { name: notAControl(name) }).or(viewsPanel(page).getByRole("button", { name: notAControl(name) }));
const rail = (page: Page) => page.getByRole("toolbar");
const switchOption = (page: Page, name: string) =>
  canvas(page).getByRole("button", { name, exact: true })
    .or(canvas(page).getByRole("link", { name, exact: true }))
    .or(canvas(page).getByRole("tab", { name, exact: true }))
    .or(canvas(page).getByRole("radio", { name, exact: true }));

/** The view named `name` is open on its own (issue #60, One view): on the canvas, not in a dialog. */
async function openedOnItsOwn(page: Page, name: RegExp) {
  await expect(canvas(page).getByRole("heading", { name }).first(), "the canvas names the opened view").toBeVisible();
  await expect(page.getByRole("dialog"), "no dialog opens").toHaveCount(0);
}

/** The views' names in the order the views panel lists them. */
async function panelOrder(page: Page, names: RegExp[]): Promise<number[]> {
  const items = await viewsPanel(page).getByRole("listitem").allTextContents();
  return items.map((text) => names.findIndex((name) => name.test(text))).filter((index) => index >= 0);
}

// ---------------------------------------------------------------------------------------------
// Seeding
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
const inputNamed = (state: ProjectState, filename: string) => {
  const input = state.inputs.find((i) => i.filename === filename);
  if (!input) throw new Error(`no view named ${filename} in the project`);
  return input;
};
/** The browser copy of a render, which its thumbnails are made from. */
const webOf = (artifact: StateArtifact) => String(artifact.meta.web ?? artifact.relPath.replace(/\.png$/, ".web.jpg"));
/** A file's path without its extension: what any of its thumbnails' addresses contain. */
const stem = (relPath: string) => relPath.replace(/\.[^./]+$/, "");

/** Ask the stand-in agent to render every view, and wait until its turn has ended with `renders` renders in the project. Failed renders are allowed. */
async function renderAll(request: APIRequestContext, projectId: string, renders: number, timeoutMs = 90_000) {
  const chat = await request.post(`/api/projects/${projectId}/chat`, { data: { text: "Make photoreal renders of my uploaded views." } });
  expect(chat.status(), await chat.text()).toBe(202);
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const state = await stateOf(request, projectId);
    const count = state.artifacts.filter((a) => a.kind === "render").length;
    if (!state.agent.running) {
      expect(count, "renders in the project when the stand-in agent finished").toBe(renders);
      return state;
    }
    if (Date.now() > deadline) throw new Error(`The stand-in agent did not finish within ${timeoutMs / 1000} s (${count} renders so far).`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/** The sample building with two versions of each view; the first version of the street side is the chosen one. */
async function seedTwoVersions(request: APIRequestContext, title: string) {
  const project = await seedProject(request, { title, views: ["street-side.jpg", "from-above.jpg"], renders: true });
  const chat = await request.post(`/api/projects/${project.id}/chat`, { data: { text: "Make photoreal renders of my uploaded views." } });
  expect(chat.status(), await chat.text()).toBe(202);
  await waitForRenders(request, project.id, 4);
  let state = await stateOf(request, project.id);
  const street = inputNamed(state, "street-side.jpg");
  const [first] = rendersOf(state, street);
  const chosen = await request.patch(`/api/projects/${project.id}/renders`, { data: { render: first!.relPath } });
  expect(chosen.ok(), await chosen.text()).toBe(true);
  state = await stateOf(request, project.id);
  return { project, state, street, above: inputNamed(state, "from-above.jpg") };
}

/**
 * Four views in every state there is at rest: the street side rendered, "broken.jpg" (not a
 * readable image) whose render failed, the view from above rendered, and the garden side, added
 * after the run, not rendered.
 */
async function seedMixed(request: APIRequestContext, title: string) {
  const project = await seedProject(request, { title, views: ["street-side.jpg"] });
  await upload(request, project.id, "broken.jpg", Buffer.from("this is not an image"));
  await upload(request, project.id, "from-above.jpg", ABOVE_BYTES);
  await renderAll(request, project.id, 2);
  await upload(request, project.id, "garden-side.jpg", STREET_BYTES);
  const state = await stateOf(request, project.id);
  const broken = inputNamed(state, "broken.jpg");
  const failed = state.jobs.find((job) => job.type === "render.view" && job.status === "failed" && (job.payload as { source?: string }).source === broken.relPath);
  expect(failed, "the render of broken.jpg failed").toBeDefined();
  return { project, state, failed: failed! };
}

// ---------------------------------------------------------------------------------------------
// Page helpers
// ---------------------------------------------------------------------------------------------

/** Counts the EventSources the page creates, so a test can wait until the page is live and send it events. */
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
/** The page has hydrated and its one event stream is connected. */
async function ready(page: Page) {
  await expect
    .poll(() => page.evaluate(() => ((window as unknown as { __eventSources?: EventSource[] }).__eventSources ?? []).filter((s) => s.readyState === EventSource.OPEN).length), {
      message: "the project's event stream is open",
      timeout: 60_000,
    })
    .toBe(1);
}
async function openRender(page: Page, url: string, search = "") {
  await trackEventStreams(page);
  await page.goto(`${url}?phase=render${search}`);
  await expect(canvas(page).getByRole("heading", { name: "Render", exact: true })).toBeVisible();
  await ready(page);
}
const nextFrames = (page: Page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
/** The addresses of the files a tile's images show, decoded. */
const imageFiles = (scope: Locator) => scope.evaluate((element) => [...element.querySelectorAll("img")].map((img) => decodeURIComponent(img.currentSrc || img.src)));

/**
 * The progress of the view's render as the page reports it, from 0 to 1, whatever scale it uses:
 * read as assistive technology gets it, so it does not matter how the bar is built. Null without a bar.
 */
async function shownProgress(page: Page, name: RegExp): Promise<number | null> {
  const client = await page.context().newCDPSession(page);
  const { nodes } = await client.send("Accessibility.getFullAXTree");
  await client.detach();
  const bar = nodes.find((node) => node.role?.value === "progressbar" && name.test(String(node.name?.value)));
  if (!bar) return null;
  const limit = (key: "valuemin" | "valuemax") => Number(bar.properties?.find((property) => property.name === key)?.value.value);
  return (Number(bar.value?.value) - limit("valuemin")) / (limit("valuemax") - limit("valuemin"));
}

/** Hand the page an event as if its event stream had delivered it. */
async function deliver(page: Page, event: unknown) {
  await page.evaluate((data) => {
    const source = ((window as unknown as { __eventSources?: EventSource[] }).__eventSources ?? []).find((s) => s.readyState === EventSource.OPEN);
    if (!source) throw new Error("the page has no open event stream");
    source.dispatchEvent(new MessageEvent("message", { data }));
  }, JSON.stringify(event));
  await nextFrames(page);
}

/** A render job of a view, as the server announces it. */
function renderJob(projectId: string, source: string, id: string, fields: Record<string, unknown>) {
  return { id, projectId, type: "render.view", payload: { source, label: "street-side" }, result: null, error: null, message: "", createdAt: Date.now(), ...fields };
}

// ---------------------------------------------------------------------------------------------
// Tiles
// ---------------------------------------------------------------------------------------------

test('tiles: on the sample building every view has exactly one tile, in the order of the views panel, with the chosen version\'s image, its name and "Version n of m"', async ({ page, request }) => {
  const { project, state, street, above } = await seedTwoVersions(request, "Sample building, two versions");
  const [street1, street2] = rendersOf(state, street);
  const [above1, above2] = rendersOf(state, above);
  await openRender(page, project.url);

  await expect(tiles(page)).toHaveCount(2);
  await expect(tile(page, STREET)).toHaveCount(1);
  await expect(tile(page, ABOVE)).toHaveCount(1);
  expect(await panelOrder(page, [STREET, ABOVE]), "the views panel lists the street side first").toEqual([0, 1]);
  await expect(tiles(page).nth(0)).toContainText(STREET);
  await expect(tiles(page).nth(1)).toContainText(ABOVE);

  // The street side's chosen version is its first; the view from above has none chosen, so its newest.
  await expect(tile(page, STREET)).toContainText(version(1, 2));
  await expect(tile(page, ABOVE)).toContainText(version(2, 2));

  await expect
    .poll(() => imageFiles(tile(page, STREET)), { message: "the street side's tile shows its chosen (first) version" })
    .toEqual(expect.arrayContaining([expect.stringContaining(`${stem(webOf(street1!))}.`)]));
  expect((await imageFiles(tile(page, STREET))).filter((file) => file.includes(`${stem(webOf(street2!))}.`)), "the version that is not chosen is not shown").toEqual([]);
  await expect
    .poll(() => imageFiles(tile(page, ABOVE)), { message: "the view from above shows its newest version" })
    .toEqual(expect.arrayContaining([expect.stringContaining(`${stem(webOf(above2!))}.`)]));
  expect((await imageFiles(tile(page, ABOVE))).filter((file) => file.includes(`${stem(webOf(above1!))}.`))).toEqual([]);

  for (const name of [STREET, ABOVE]) {
    const image = tile(page, name).getByRole("img", { name: /^Render: / });
    await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), { message: "the tile's image loads" }).toBe(true);
  }
});

test('tiles: views without a render each have their tile with "Not rendered", and with no look yet the canvas leads to Look; with no views it leads to Model', async ({ page, request }) => {
  const project = await seedProject(request, { title: "Views, no look yet", views: ["street-side.jpg", "from-above.jpg"] });
  await openRender(page, project.url);
  await expect(tiles(page)).toHaveCount(2);
  await expect(tiles(page).nth(0)).toContainText(STREET);
  await expect(tiles(page).nth(1)).toContainText(ABOVE);
  for (const name of [STREET, ABOVE]) {
    await expect(tile(page, name)).toContainText("Not rendered");
    await expect(tile(page, name)).not.toContainText(/Version\s+\d/);
  }
  const toLook = canvas(page).getByRole("link", { name: /look/i }).or(canvas(page).getByRole("button", { name: /look/i }));
  await toLook.click();
  await expect(page).toHaveURL(/[?&]phase=look(&|$)/);
  await expect(canvas(page).getByRole("heading", { name: "Look", exact: true })).toBeVisible();

  const empty = await seedProject(request, { title: "No views yet" });
  await openRender(page, empty.url);
  await expect(canvas(page).getByRole("listitem"), "no tiles without views").toHaveCount(0);
  const toModel = canvas(page).getByRole("link", { name: /model|add views/i }).or(canvas(page).getByRole("button", { name: /model|add views/i }));
  await toModel.click();
  await expect(page).toHaveURL(/[?&]phase=model(&|$)/);
});

// ---------------------------------------------------------------------------------------------
// A running render
// ---------------------------------------------------------------------------------------------

test('progress: while a render runs its tile shows "Rendering" and its progress, which follows the render\'s; when it finishes the tile shows the new version without a reload', async ({ page, request }) => {
  const project = await seedProject(request, { title: "Progress", views: ["street-side.jpg", "from-above.jpg"], renders: true });
  const state = await stateOf(request, project.id);
  const street = inputNamed(state, "street-side.jpg");
  const [first] = rendersOf(state, street);
  // The stubbed image model answers at once, so the render is played to the page as the events the
  // server sends for one: the job waiting, running at 30 % and 60 %, the new version, the job done.
  // The new version's files are copies of the first, under their own names, so they can be served.
  const stamp = Date.now().toString(36);
  const nextPath = `renders/e2e-${stamp}-street-side-2.png`;
  const nextWeb = nextPath.replace(/\.png$/, ".web.jpg");
  const folder = projectFolder(project.id);
  copyFileSync(join(folder, first!.relPath), join(folder, nextPath));
  copyFileSync(join(folder, webOf(first!)), join(folder, nextWeb));

  await openRender(page, project.url);
  const streetTile = tile(page, STREET);
  await expect(streetTile).toContainText(version(1, 1));
  await expect(streetTile).not.toContainText("Rendering");
  await page.evaluate(() => Object.assign(window, { __notReloaded: true }));

  const at = Date.now();
  const job = {
    id: `job-e2e-${stamp}`, projectId: project.id, type: "render.view", payload: { source: street.relPath, label: "street-side" },
    result: null, error: null, createdAt: at, message: "",
  };
  await deliver(page, { type: "job.updated", job: { ...job, status: "queued", progress: 0, startedAt: null, finishedAt: null } });
  await expect(streetTile).toContainText("Rendering");

  await deliver(page, { type: "job.updated", job: { ...job, status: "running", progress: 0.3, message: "Rendering", startedAt: at, finishedAt: null } });
  await expect.poll(() => shownProgress(page, STREET), { message: "the tile shows the render's progress" }).toBeCloseTo(0.3, 2);
  await deliver(page, { type: "job.updated", job: { ...job, status: "running", progress: 0.6, message: "Rendering", startedAt: at, finishedAt: null } });
  await expect.poll(() => shownProgress(page, STREET), { message: "the tile's progress moves on with the render's" }).toBeCloseTo(0.6, 2);

  const { final: _final, ...meta } = first!.meta;
  const newVersion = { ...first!, id: `render-e2e-${stamp}`, relPath: nextPath, jobId: job.id, createdAt: at + 1_000, meta: { ...meta, web: nextWeb, attempt: 2 } };
  await deliver(page, { type: "artifact.created", artifact: newVersion });
  await deliver(page, { type: "job.updated", job: { ...job, status: "succeeded", progress: 1, message: "Rendering", startedAt: at, finishedAt: at + 1_000, result: { relPath: nextPath } } });

  await expect(streetTile).toContainText(version(2, 2));
  await expect(streetTile).not.toContainText("Rendering");
  await expect(streetTile.getByRole("progressbar"), "no progress once it has finished").toHaveCount(0);
  await expect
    .poll(() => imageFiles(streetTile), { message: "the tile shows the new version" })
    .toEqual(expect.arrayContaining([expect.stringContaining(`${stem(nextWeb)}.`)]));
  await expect.poll(async () => (await imageFiles(streetTile)).filter((file) => file.includes(`${stem(webOf(first!))}.`)), { message: "the old version is no longer shown" }).toEqual([]);
  expect(await page.evaluate(() => (window as unknown as { __notReloaded?: boolean }).__notReloaded), "the page was not reloaded").toBe(true);
});

// Until the new picture can show, the tile does not already claim the new version over the old picture.
test("progress: while the new version's picture cannot load yet, the tile keeps saying Rendering; once it loads it shows the new version", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Picture on its way", views: ["street-side.jpg", "from-above.jpg"], renders: true });
  const state = await stateOf(request, project.id);
  const street = inputNamed(state, "street-side.jpg");
  const [first] = rendersOf(state, street);
  const name = `e2e-${Date.now().toString(36)}-street-side-2`;
  const nextPath = `renders/${name}.png`;
  const nextWeb = `renders/${name}.web.jpg`;
  const folder = projectFolder(project.id);
  copyFileSync(join(folder, first!.relPath), join(folder, nextPath));
  copyFileSync(join(folder, webOf(first!)), join(folder, nextWeb));

  // Every request for the new version's picture is held until the test lets it through.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route((url) => decodeURIComponent(url.pathname).includes(name), async (route) => {
    await held;
    await route.continue();
  });
  await openRender(page, project.url);
  const streetTile = tile(page, STREET);
  await expect(streetTile).toContainText(version(1, 1));

  const at = Date.now();
  const job = renderJob(project.id, street.relPath, `job-${name}`, { startedAt: at, finishedAt: null });
  await deliver(page, { type: "job.updated", job: { ...job, status: "running", progress: 0.9 } });
  await expect(streetTile).toContainText("Rendering");
  await expect(viewItem(page, STREET)).toContainText("Rendering");

  const { final: _final, ...meta } = first!.meta;
  await deliver(page, { type: "artifact.created", artifact: { ...first!, id: `render-${name}`, relPath: nextPath, jobId: job.id, createdAt: at + 1_000, meta: { ...meta, web: nextWeb, attempt: 2 } } });
  await deliver(page, { type: "job.updated", job: { ...job, status: "succeeded", progress: 1, finishedAt: at + 1_000 } });
  // The views panel has no picture to wait for: once it no longer says so, the page knows the render has finished.
  await expect(viewItem(page, STREET), "the page knows the render has finished").not.toContainText("Rendering");
  await expect(streetTile, "the tile still says the view is rendering").toContainText("Rendering");
  await expect(streetTile, "the new version is not claimed before its picture shows").not.toContainText(version(2, 2));

  release();
  await expect(streetTile).toContainText(version(2, 2));
  await expect(streetTile).not.toContainText("Rendering");
  await expect
    .poll(() => imageFiles(streetTile), { message: "the tile shows the new version" })
    .toEqual(expect.arrayContaining([expect.stringContaining(`${stem(nextWeb)}.`)]));
});

// Scope: "the time left when it is known". The render's own status line states how long its step
// takes ("Rendering (about 20 seconds)", packages/render/src/jobs.ts), so the time is known early.
test("progress: a running render whose status line states a time shows the time left, and it counts down without new events; a waiting one shows none", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Stated time", views: ["street-side.jpg", "from-above.jpg"], renders: true });
  const state = await stateOf(request, project.id);
  const street = inputNamed(state, "street-side.jpg");
  const above = inputNamed(state, "from-above.jpg");
  await openRender(page, project.url);
  await deliver(page, { type: "job.updated", job: renderJob(project.id, above.relPath, "job-waiting", { status: "queued", progress: 0, startedAt: null, finishedAt: null }) });
  await deliver(page, {
    type: "job.updated",
    job: renderJob(project.id, street.relPath, "job-stated", { status: "running", progress: 0.15, message: "Rendering (about 20 seconds)", startedAt: Date.now(), finishedAt: null }),
  });
  const LEFT = /(\d+)\s*(s|sec|seconds?|min|minutes?)\b[^.]*?\bleft/i;
  const secondsShown = async () => {
    const match = LEFT.exec(await tile(page, STREET).innerText());
    return match ? Number(match[1]) * (/^m/i.test(match[2]!) ? 60 : 1) : null;
  };
  await expect(tile(page, STREET)).toContainText("Rendering");
  await expect(tile(page, ABOVE)).toContainText("Rendering");
  await expect.poll(secondsShown, { message: "at 15 % the tile already shows the time left the status line states" }).not.toBeNull();
  const first = (await secondsShown())!;
  expect(first, `${first} s left for a step stated as about 20 seconds`).toBeGreaterThanOrEqual(10);
  expect(first).toBeLessThanOrEqual(30);
  await expect.poll(async () => (await secondsShown()) ?? Number.POSITIVE_INFINITY, { message: "the time left goes down with no new event", timeout: 15_000 }).toBeLessThan(first);
  await expect(tile(page, ABOVE), "a render waiting its turn has no time left yet").not.toContainText(/\bleft/i);
});

// ---------------------------------------------------------------------------------------------
// Failed renders and filters. "broken.jpg" is not a readable image, so its render fails with the
// program's own message, and its thumbnail is refused with a 404 by design (#56): that request is
// the only console error allowed.
// ---------------------------------------------------------------------------------------------

test.describe("a project with a failed render", () => {
  test.use({ allowedConsoleErrors: [/Failed to load resource.*404.*\/(thumbs|files)\//] });

  test("failed: a failed render shows on its tile and in the views panel that it failed, with its reason in a sentence a person can act on; the tiles keep the panel's order; opening it goes to the view, which says its picture cannot be shown", async ({ page, request }) => {
    const { failureReason } = await phases();
    const { project, state, failed } = await seedMixed(request, "A failed render");
    await openRender(page, project.url);
    const brokenTile = tile(page, BROKEN);
    await expect(brokenTile).toContainText("Failed");
    const reason = failureReason(failed.error);
    await expect(brokenTile).toContainText(reason);
    await expect(brokenTile, "not the program's own message").not.toContainText(failed.error ?? "(no stored error)");
    await expect(tile(page, STREET)).not.toContainText("Failed");
    await expect(tile(page, ABOVE)).not.toContainText("Failed");
    await expect(viewItem(page, BROKEN), "the views panel agrees with the tile").toContainText("Failed");
    await expect(viewItem(page, GARDEN)).toContainText("Not rendered");

    const expected: RegExp[] = [STREET, BROKEN, ABOVE, GARDEN];
    await expect(tiles(page)).toHaveCount(4);
    for (const [index, name] of expected.entries()) await expect(tiles(page).nth(index)).toContainText(name);
    expect(await panelOrder(page, expected), "the views panel lists them in the same order").toEqual([0, 1, 2, 3]);

    await openControl(brokenTile, BROKEN).click();
    await expect(page, "the opened view is in the address").toHaveURL(new RegExp(`[?&]view=${inputNamed(state, "broken.jpg").id}(&|$)`));
    await openedOnItsOwn(page, BROKEN);
    // Not "could not be read": the reason its render failed, which stands under the name, may say that too.
    await expect(canvas(page), "the canvas says the picture cannot be shown").toContainText(/\b(can(no|’|')t|could ?n[o’']t|could not)\b[^.]*\bshown\b/i);
  });

  test("filters: choosing a filter changes the address and shows only matching tiles; a reload keeps it; a state with no views has no filter", async ({ page, request }) => {
    const { project } = await seedMixed(request, "Filters");
    await openRender(page, project.url);
    await expect(filter(page, "All", 4)).toHaveCount(1);
    await expect(filter(page, "To review", 2)).toHaveCount(1);
    await expect(filter(page, "Failed", 1)).toHaveCount(1);
    await expect(filter(page, "Not rendered", 1)).toHaveCount(1);
    await expect(anyFilter(page, "Rendering"), "no view is rendering, so there is no Rendering filter").toHaveCount(0);
    await expect(tiles(page)).toHaveCount(4);

    const before = page.url();
    await filter(page, "Failed", 1).click();
    await expect(page).not.toHaveURL(before);
    await expect(tiles(page)).toHaveCount(1);
    await expect(tiles(page).first()).toContainText(BROKEN);
    const filtered = page.url();

    await page.reload();
    await expect(canvas(page).getByRole("heading", { name: "Render", exact: true })).toBeVisible();
    expect(page.url(), "the reload keeps the address").toBe(filtered);
    await expect(tiles(page)).toHaveCount(1);
    await expect(tiles(page).first()).toContainText(BROKEN);

    await filter(page, "To review", 2).click();
    await expect(tiles(page)).toHaveCount(2);
    await expect(tiles(page).nth(0)).toContainText(STREET);
    await expect(tiles(page).nth(1)).toContainText(ABOVE);

    await filter(page, "Not rendered", 1).click();
    await expect(tiles(page)).toHaveCount(1);
    await expect(tiles(page).first()).toContainText(GARDEN);

    await filter(page, "All", 4).click();
    await expect(tiles(page)).toHaveCount(4);
  });
});

// Scope: "a filter with no views is absent", also when the filter in the address loses its last view.
test("filters: when the chosen state loses its last view the filter is gone and the grid is not left empty, live and when the address is opened again", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Filter that empties", views: ["street-side.jpg", "from-above.jpg"], renders: true });
  const street = inputNamed(await stateOf(request, project.id), "street-side.jpg");
  await openRender(page, project.url);
  const at = Date.now();
  await deliver(page, { type: "job.updated", job: renderJob(project.id, street.relPath, "job-empties", { status: "running", progress: 0.4, startedAt: at, finishedAt: null }) });
  await filter(page, "Rendering", 1).click();
  await expect(tiles(page)).toHaveCount(1);
  const rendering = page.url();

  // The last render finishes while "Rendering" is chosen.
  await deliver(page, { type: "job.updated", job: renderJob(project.id, street.relPath, "job-empties", { status: "succeeded", progress: 1, startedAt: at, finishedAt: Date.now() }) });
  await expect(anyFilter(page, "Rendering"), "no view is rendering any more, so there is no Rendering filter").toHaveCount(0);
  await expect(tiles(page), "the grid shows the views, not nothing").toHaveCount(2);

  // The address that chose "Rendering", opened again when nothing renders.
  await page.goto(rendering);
  await expect(canvas(page).getByRole("heading", { name: "Render", exact: true })).toBeVisible();
  await expect(anyFilter(page, "Rendering")).toHaveCount(0);
  await expect(tiles(page)).toHaveCount(2);
});

test.describe("a failed render followed by many others", () => {
  test.use({ allowedConsoleErrors: [/Failed to load resource.*404.*\/thumbs\//] });

  test('kept jobs: a view whose latest render failed still says "Failed" after more than 30 newer renders of other views, live and after a reload', async ({ page, request }) => {
    test.setTimeout(360_000);
    const project = await seedProject(request, { title: "Failure under many renders" });
    // broken.jpg first, so the stand-in agent renders it (and fails) before the 31 other views.
    await upload(request, project.id, "broken.jpg", Buffer.from("this is not an image"));
    for (let index = 1; index <= 31; index++) await upload(request, project.id, `view-${String(index).padStart(2, "0")}.jpg`, index % 2 ? STREET_BYTES : ABOVE_BYTES);
    await openRender(page, project.url);
    await expect(tiles(page)).toHaveCount(32);

    await renderAll(request, project.id, 31, 300_000);

    // Live: the page followed the 31 renders through its event stream.
    await expect(tile(page, BROKEN)).toContainText("Failed");
    await expect(tile(page, BROKEN)).not.toContainText("Not rendered");
    // Opened again: the state the page first receives.
    await page.reload();
    await expect(canvas(page).getByRole("heading", { name: "Render", exact: true })).toBeVisible();
    await expect(tile(page, BROKEN)).toContainText("Failed");
    await expect(tile(page, BROKEN)).not.toContainText("Not rendered");
    await expect(filter(page, "Failed", 1)).toHaveCount(1);
  });
});

// ---------------------------------------------------------------------------------------------
// Opening a view, the switch, Back
// ---------------------------------------------------------------------------------------------

test("open: a tile and a views panel entry each open their view and put it in the address; one Back returns to the previous address and to all views", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Open a view", views: ["street-side.jpg", "from-above.jpg"], renders: true });
  const state = await stateOf(request, project.id);
  const above = inputNamed(state, "from-above.jpg");
  const street = inputNamed(state, "street-side.jpg");
  await openRender(page, project.url);

  for (const [where, view, name] of [["a tile", above, ABOVE], ["the views panel", street, STREET]] as const) {
    const previous = page.url();
    if (where === "a tile") await openControl(tile(page, name), name).click();
    else await viewItem(page, name).click();
    await openedOnItsOwn(page, name);
    await expect(page, `${where}: the view is in the address`).toHaveURL(new RegExp(`[?&]view=${view.id}(&|$)`));
    await page.goBack();
    await expect(page, `${where}: one Back returns to the previous address`).toHaveURL(previous);
    await expect(grid(page), `${where}: back on all views`).toBeVisible();
  }
});

test('switch: "One view" opens the selected view, or a view when none is selected; "All views" returns to the grid', async ({ page, request }) => {
  const project = await seedProject(request, { title: "Switch", views: ["street-side.jpg", "from-above.jpg"], renders: true });
  const above = inputNamed(await stateOf(request, project.id), "from-above.jpg");
  await openRender(page, project.url, `&view=${above.id}`);
  await expect(grid(page)).toBeVisible();
  await switchOption(page, "One view").click();
  await openedOnItsOwn(page, ABOVE);
  await switchOption(page, "All views").click();
  await expect(grid(page)).toBeVisible();

  await openRender(page, project.url);
  await switchOption(page, "One view").click();
  await openedOnItsOwn(page, /street.side|from.above/i);
});

// ---------------------------------------------------------------------------------------------
// The rail's Download
// ---------------------------------------------------------------------------------------------

test("rail: Download saves the chosen version of the selected view, at working size", async ({ page, request }) => {
  const { project, state, street } = await seedTwoVersions(request, "Download from the rail");
  const [chosen, other] = rendersOf(state, street);
  // The stand-in model makes the same picture twice; the chosen version is given its own pixels so
  // the file that arrives shows which version it is.
  const marked: Buffer = await sharp({ create: { width: 1426, height: 713, channels: 3, background: "#5a6b7c" } }).png().toBuffer();
  writeFileSync(join(projectFolder(project.id), chosen!.relPath), marked);
  await openRender(page, project.url, `&view=${street.id}`);

  const download = page.waitForEvent("download");
  await rail(page).getByRole("button", { name: /^Download\b/ }).click();
  const file = readFileSync(await (await download).path());
  expect(file.equals(marked), "the file is the chosen version of the selected view").toBe(true);
  expect(file.equals(readFileSync(join(projectFolder(project.id), other!.relPath))), "not the other version").toBe(false);
});

test("rail: Download and its key save nothing when no view is selected, or when the selected view has no render", async ({ page, request }) => {
  const { phaseTools } = await phases();
  const key = phaseTools("render").find((tool) => /^download\b/i.test(tool.name))?.shortcut;
  expect(key, "the Download tool has a key").toBeTruthy();
  const project = await seedProject(request, { title: "Download without a usable selection", views: ["street-side.jpg"], renders: true });
  const garden = await upload(request, project.id, "garden-side.jpg", STREET_BYTES);
  const downloads: string[] = [];
  page.on("download", (download) => downloads.push(download.suggestedFilename()));

  for (const search of ["", `&view=${garden.id}`]) {
    await openRender(page, project.url, search);
    // A button that cannot be used can still be clicked; Playwright would wait for it to be enabled.
    await rail(page).getByRole("button", { name: /^Download\b/ }).click({ force: true });
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press(key!);
    await page.waitForTimeout(1_500);
    expect(downloads, `nothing was saved (${search ? "the selected view has no render" : "no view selected"})`).toEqual([]);
  }
});

// ---------------------------------------------------------------------------------------------
// Keyboard
// ---------------------------------------------------------------------------------------------

test("keyboard: the filters and the tiles are reached with Tab and work with Enter", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Keyboard", views: ["street-side.jpg", "from-above.jpg"], renders: true });
  await upload(request, project.id, "garden-side.jpg", STREET_BYTES);
  await openRender(page, project.url);

  const tabTo = async (target: Locator, what: string) => {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    let reached = false;
    for (let presses = 0; presses < 80 && !reached; presses++) {
      await page.keyboard.press("Tab");
      reached = await target.evaluate((element) => element === document.activeElement);
    }
    expect(reached, `Tab reaches ${what}`).toBe(true);
  };

  await tabTo(filter(page, "Not rendered", 1), 'the filter "Not rendered"');
  await page.keyboard.press("Enter");
  await expect(tiles(page)).toHaveCount(1);
  await filter(page, "All", 3).focus();
  await page.keyboard.press("Enter");
  await expect(tiles(page)).toHaveCount(3);

  await tabTo(openControl(tile(page, ABOVE), ABOVE), "the tile of the view from above");
  await page.keyboard.press("Enter");
  await openedOnItsOwn(page, ABOVE);
});
