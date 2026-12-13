// Issue #60: Render, one view. A view is looked at on the canvas itself, not in a dialog: its
// render, the original beside it to compare, its versions, zoom, the downloads, and a chip in the
// assistant's composer saying which view and version a message is about.
//
// One browser test per flow an architect goes through. They find things by role and name, act,
// and check what happened: the address, the file the page shows or saves, what the server stored,
// what the chat route was sent, which requests were made. How One view looks (sizes, positions,
// labels, marks, the layout at a width) is not tested here: it is reviewed in the running app
// (.claude/rules/testing.md, "Tests cover what the app does, not how it looks").
//
// What these tests find in the page:
// - One view opens from Render by choosing a view's tile, the "One view" option of the switch, or a
//   view in the views panel; a heading in the canvas (the page's main region) names the view. The
//   address keeps phase=render and view=<the view's id> and holds which version is shown.
// - The render shown is an img whose accessible name starts with "Render", showing the version's
//   file (its working-size copy or a thumbnail of it); the original is an img named "Original...".
// - The versions are a list named "...versions..." with a button or link "Version n" per version;
//   "Use this version" chooses the version shown.
// - The rail's tools (lib/phases.ts) and their keys: "Compare with the original", "Zoom in",
//   "Zoom out", "Fit", "Download". In compare the divider is a slider named "...original...".
// - The canvas has "Download" (the working-size file of the version shown) and "Download 4K".
// - The composer's chip has a button named "Remove ..."; a message sent with it posts
//   { text, about: { render: <relPath of the version shown> } } to the chat route.
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { expect, sampleViewPath, seedProject, test } from "./support/harness.ts";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
// sharp is a dependency of @renderism/render; the web app does not depend on it directly.
const sharp: any = createRequire(join(repoRoot, "packages/render/package.json"))("sharp");
/** The shell's tools (lib/phases.ts), loaded per test so a missing export fails the test, not the file. */
const phases = () => import("../lib/phases.ts");

type StateInput = { id: string; kind: string; filename: string; relPath: string };
type StateArtifact = { id: string; kind: string; relPath: string; label: string; meta: Record<string, unknown>; createdAt: number };
type StateMessage = { role: string; kind: string; data: { text?: string } };
type StateJob = { id: string; type: string; status: string };
type ProjectState = { inputs: StateInput[]; artifacts: StateArtifact[]; jobs: StateJob[]; messages: StateMessage[]; agent: { running: boolean } };

const STREET_BYTES = readFileSync(sampleViewPath("street-side.jpg"));
const ABOVE_BYTES = readFileSync(sampleViewPath("from-above.jpg"));
const STREET = /street.side/i;
const ABOVE = /from.above/i;
const GARDEN = /garden.side/i;
const FOUR_K_FILE = /\.4k\.png/i;

const projectFolder = (projectId: string) => join(process.env.RENDERISM_E2E_DIR ?? "", "data", "projects", projectId);
/** A file's path without its extension: what the addresses of it and of its thumbnails contain. */
const stem = (relPath: string) => relPath.replace(/\.[^./]+$/, "");
const inAddress = (view: StateInput) => new RegExp(`[?&]view=${view.id}(&|$)`);

// ---------------------------------------------------------------------------------------------
// Locators
// ---------------------------------------------------------------------------------------------

const canvas = (page: Page) => page.getByRole("main");
const grid = (page: Page) => canvas(page).getByRole("list", { name: /\bviews\b/i });
const tile = (page: Page, name: RegExp) => grid(page).getByRole("listitem").filter({ hasText: name });
const openControl = (scope: Locator, name: RegExp) => scope.getByRole("link", { name }).or(scope.getByRole("button", { name })).first();
const viewHeading = (page: Page, name: RegExp) => canvas(page).getByRole("heading", { name }).first();
const viewsPanel = (page: Page) => page.getByRole("region", { name: /^Views/ }).or(page.getByRole("complementary", { name: /^Views/ }));
/**
 * A view's own entry in the panel: a link or button named with the view's name, but not one of the
 * shot list's controls beside it (issue #39: "Rename …", "Move … down", "Leave out …", "Include …").
 */
const notAControl = (name: RegExp) => new RegExp(`^(?!.*\\b(?:rename|move|leave|exclude|include)\\b)(?=.*(?:${name.source}))`, name.flags.includes("i") ? name.flags : `${name.flags}i`);
const viewItem = (page: Page, name: RegExp) => viewsPanel(page).getByRole("link", { name: notAControl(name) }).or(viewsPanel(page).getByRole("button", { name: notAControl(name) }));
const railTool = (page: Page, name: RegExp) => page.getByRole("toolbar").getByRole("button", { name });
const assistant = (page: Page) => page.getByRole("complementary", { name: "Assistant" });
const messageBox = (page: Page) => page.getByRole("textbox", { name: "Message to the agent" });
const removeChip = (page: Page) => assistant(page).getByRole("button", { name: /^remove\b/i });
const renderImage = (page: Page) => canvas(page).getByRole("img", { name: /^Render\b/ }).filter({ visible: true }).first();
const originalImage = (page: Page) => canvas(page).getByRole("img", { name: /^Original\b/ }).filter({ visible: true }).first();
const strip = (page: Page) => canvas(page).getByRole("list", { name: /versions/i });
const versionControl = (page: Page, n: number) => {
  const name = new RegExp(`\\bVersion ${n}\\b`);
  return strip(page).getByRole("button", { name }).or(strip(page).getByRole("link", { name })).first();
};
const divider = (page: Page) => canvas(page).getByRole("slider", { name: /original/i });
const switchOption = (page: Page, name: string) =>
  canvas(page).getByRole("button", { name, exact: true })
    .or(canvas(page).getByRole("link", { name, exact: true }))
    .or(canvas(page).getByRole("tab", { name, exact: true }))
    .or(canvas(page).getByRole("radio", { name, exact: true }));
const downloadWorking = (page: Page) =>
  canvas(page).getByRole("link", { name: /^Download(?!.*4K)/i }).or(canvas(page).getByRole("button", { name: /^Download(?!.*4K)/i })).first();

/** The address of the file an image shows, decoded. */
const fileOf = (image: Locator) => image.evaluate((img: HTMLImageElement) => decodeURIComponent(img.currentSrc || img.src));
const loaded = (image: Locator) => expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), { message: "the image loads" }).toBe(true);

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

/** Wait until the stand-in agent's turn has ended. */
async function agentIdle(request: APIRequestContext, projectId: string, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const state = await stateOf(request, projectId);
    if (!state.agent.running) return state;
    if (Date.now() > deadline) throw new Error(`the stand-in agent did not finish within ${timeoutMs / 1000} s`);
    await new Promise((resolve) => setTimeout(resolve, 250));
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
/** A project with the given views (name and bytes, in this order), each rendered `versions` times by the stand-in agent. */
async function seed(request: APIRequestContext, title: string, views: [string, Buffer][], versions: number) {
  const project = await seedProject(request, { title });
  for (const [name, bytes] of views) await upload(request, project.id, name, bytes);
  let state = await stateOf(request, project.id);
  for (let round = 1; round <= versions; round++) state = await renderAll(request, project.id, views.length * round);
  return { project, state };
}
async function choose(request: APIRequestContext, projectId: string, render: StateArtifact) {
  const chosen = await request.patch(`/api/projects/${projectId}/renders`, { data: { render: render.relPath } });
  expect(chosen.ok(), await chosen.text()).toBe(true);
}
/** The view from above with two versions; the first, not the newest, is the chosen one. */
async function seedTwoVersions(request: APIRequestContext, title: string) {
  const { project, state } = await seed(request, title, [["from-above.jpg", ABOVE_BYTES]], 2);
  const view = inputNamed(state, "from-above.jpg");
  const [first, second] = rendersOf(state, view);
  await choose(request, project.id, first!);
  return { project, view, first: first!, second: second! };
}
/** Make the 4K file of a render, as "Download 4K" does (free here: the image model is the stand-in). */
async function make4k(request: APIRequestContext, projectId: string, render: StateArtifact): Promise<string> {
  const made = await request.post(`/api/projects/${projectId}/renders`, { data: { render: render.relPath } });
  expect(made.ok(), await made.text()).toBe(true);
  return ((await made.json()) as { hires: { relPath: string } }).hires.relPath;
}
/** Give a render's working-size PNG its own pixels, so a saved file shows which version it is; returns the PNG. */
async function paint(projectId: string, render: StateArtifact, color: string): Promise<Buffer> {
  const png: Buffer = await sharp({ create: { width: Number(render.meta.width), height: Number(render.meta.height), channels: 3, background: color } }).png().toBuffer();
  writeFileSync(join(projectFolder(projectId), render.relPath), png);
  return png;
}

// ---------------------------------------------------------------------------------------------
// Page helpers
// ---------------------------------------------------------------------------------------------

/** Counts the EventSources the page creates, so a test can wait until the page is live and hand it events. */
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
/** The page has hydrated and its one event stream is connected (and the state it reloads on connecting has arrived). */
async function ready(page: Page) {
  await expect
    .poll(() => page.evaluate(() => ((window as unknown as { __eventSources?: EventSource[] }).__eventSources ?? []).filter((s) => s.readyState === EventSource.OPEN).length), {
      message: "the project's event stream is open",
      timeout: 60_000,
    })
    .toBe(1);
  await page.waitForTimeout(300);
}
const nextFrames = (page: Page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

async function openRender(page: Page, url: string) {
  await trackEventStreams(page);
  await page.goto(`${url}?phase=render`);
  await expect(canvas(page).getByRole("heading", { name: "Render", exact: true })).toBeVisible();
  await ready(page);
}
/** One view of the view named `name` is on the canvas, and nothing opened in a dialog. */
async function inOneView(page: Page, name: RegExp) {
  await expect(viewHeading(page, name), "the canvas names the view").toBeVisible();
  await expect(page.getByRole("dialog"), "nothing opens in a dialog").toHaveCount(0);
}
/** Open Render on All views and choose the view's tile. */
async function openOneView(page: Page, url: string, name: RegExp) {
  await openRender(page, url);
  await openControl(tile(page, name), name).click();
  await inOneView(page, name);
}
/** The render on the canvas shows this version's file. */
async function showsVersion(page: Page, render: StateArtifact) {
  await expect.poll(() => fileOf(renderImage(page)), { message: `the canvas shows ${render.relPath}` }).toContain(`${stem(render.relPath)}.`);
  await loaded(renderImage(page));
}
/** The key of the Render tool whose name matches. */
async function toolKey(pattern: RegExp): Promise<string> {
  const { phaseTools } = await phases();
  const tool = phaseTools("render").find((candidate) => pattern.test(candidate.name));
  expect(tool, `the Render rail has a tool matching ${pattern}`).toBeTruthy();
  return tool!.shortcut;
}
/** Press a key with the focus on the page: a named key ("ArrowDown") as that key, a character ("+", "c") as typed. */
async function pressKey(page: Page, key: string) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  if (key.length > 1) await page.keyboard.press(key);
  else await page.keyboard.type(key);
  await nextFrames(page);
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

// =============================================================================================
// Criterion: opening a view in Render shows its chosen version on the canvas, not in a dialog;
// the address holds the view and the version; a reload shows the same image.
// =============================================================================================

test("open: a view opens on the canvas with its chosen version, not in a dialog; its address, reloaded or opened in another tab, shows the same version, also after another one is chosen", async ({ page, request }) => {
  const { project, view, first, second } = await seedTwoVersions(request, "One view opens");
  await openOneView(page, project.url, ABOVE);
  await showsVersion(page, first);
  await expect(page).toHaveURL(inAddress(view));
  const opened = page.url();

  // Another version becomes the chosen one: the address still names the version that was shown.
  await choose(request, project.id, second);
  const tab = await page.context().newPage();
  await tab.goto(opened);
  await inOneView(tab, ABOVE);
  await showsVersion(tab, first);
  await tab.close();
  await page.reload();
  await inOneView(page, ABOVE);
  await showsVersion(page, first);

  // The switch and the views panel open One view too.
  await switchOption(page, "All views").click();
  await expect(grid(page)).toBeVisible();
  await switchOption(page, "One view").click();
  await inOneView(page, ABOVE);
  await switchOption(page, "All views").click();
  await viewItem(page, ABOVE).click();
  await inOneView(page, ABOVE);
});

// =============================================================================================
// Criterion: choosing a version shows it; "Use this version" changes the chosen one and it is
// still chosen after a reload. Scope: Download saves the working-size file of the version shown.
// =============================================================================================

test('versions: choosing a version shows it and Download saves its file; "Use this version" makes it the chosen one, still chosen after a reload', async ({ page, request }) => {
  const { project, view, first, second } = await seedTwoVersions(request, "Choose a version");
  await paint(project.id, first, "#1f3fd0");
  const shown = await paint(project.id, second, "#d03a1f");
  await openOneView(page, project.url, ABOVE);
  await showsVersion(page, first);

  await versionControl(page, 2).click();
  await showsVersion(page, second);
  for (const [where, click] of [
    ["the canvas", () => downloadWorking(page).click()],
    ["the rail", () => railTool(page, /^Download\b/).click()],
  ] as const) {
    const download = page.waitForEvent("download");
    await click();
    expect(readFileSync(await (await download).path()).equals(shown), `Download in ${where} saves the version shown`).toBe(true);
  }

  await canvas(page).getByRole("button", { name: "Use this version" }).click();
  await expect.poll(async () => rendersOf(await stateOf(request, project.id), view)[1]!.meta.final, { message: "version 2 is stored as the chosen one" }).toBe(true);
  expect(rendersOf(await stateOf(request, project.id), view)[0]!.meta.final, "version 1 no longer").toBeFalsy();
  await page.reload();
  await inOneView(page, ABOVE);
  await showsVersion(page, second);

  // Opened afresh, the view shows its chosen version: the one just chosen.
  await openOneView(page, project.url, ABOVE);
  await showsVersion(page, second);
});

// =============================================================================================
// Criteria: arrow keys change the shown version; up and down arrow keys move to the previous and
// next view of the views panel. Keys do nothing while the user types in a field.
// =============================================================================================

test("keys: left and right move through the versions, up and down through the views in the panel's order, also right after a view is chosen in the panel, and none of them act while the user types", async ({ page, request }) => {
  const { project, state } = await seed(request, "Keys", [["street-side.jpg", STREET_BYTES], ["from-above.jpg", ABOVE_BYTES], ["garden-side.jpg", STREET_BYTES]], 2);
  const [street, above, garden] = ["street-side.jpg", "from-above.jpg", "garden-side.jpg"].map((name) => inputNamed(state, name)) as [StateInput, StateInput, StateInput];
  await openOneView(page, project.url, ABOVE);
  await showsVersion(page, rendersOf(state, above)[1]!);

  await pressKey(page, "ArrowLeft");
  await showsVersion(page, rendersOf(state, above)[0]!);
  await pressKey(page, "ArrowRight");
  await showsVersion(page, rendersOf(state, above)[1]!);

  await pressKey(page, "ArrowDown");
  await inOneView(page, GARDEN);
  await showsVersion(page, rendersOf(state, garden)[1]!);
  await expect(page).toHaveURL(inAddress(garden));
  await pressKey(page, "ArrowUp");
  await pressKey(page, "ArrowUp");
  await inOneView(page, STREET);
  await showsVersion(page, rendersOf(state, street)[1]!);
  await expect(page).toHaveURL(inAddress(street));

  // Arrived at a view by clicking it in the views panel, the arrow keys work straight away: the
  // focus is left where the click put it, as a user's would be.
  await viewItem(page, ABOVE).click();
  await inOneView(page, ABOVE);
  await expect(page).toHaveURL(inAddress(above));
  await page.keyboard.press("ArrowLeft");
  await showsVersion(page, rendersOf(state, above)[0]!);
  await page.keyboard.press("ArrowRight");
  await showsVersion(page, rendersOf(state, above)[1]!);
  await page.keyboard.press("ArrowDown");
  await inOneView(page, GARDEN);
  await showsVersion(page, rendersOf(state, garden)[1]!);
  await expect(page, "Down after choosing a view in the panel moves to the next view").toHaveURL(inAddress(garden));
  await page.keyboard.press("ArrowUp");
  await inOneView(page, ABOVE);
  await expect(page, "Up moves back to the previous view").toHaveURL(inAddress(above));
  await page.keyboard.press("ArrowUp");
  await inOneView(page, STREET);
  await showsVersion(page, rendersOf(state, street)[1]!);
  await expect(page).toHaveURL(inAddress(street));

  const address = page.url();
  await messageBox(page).click();
  await page.keyboard.type("Make the wall");
  for (const key of ["ArrowLeft", "ArrowUp", "ArrowDown", "ArrowRight"]) await page.keyboard.press(key);
  await page.waitForTimeout(500);
  expect(page.url(), "typing moved nothing").toBe(address);
  await showsVersion(page, rendersOf(state, street)[1]!);
  await expect(messageBox(page)).toHaveValue("Make the wall");
});

// =============================================================================================
// Criterion: compare shows the original and the render in one frame; while dragging the divider
// for two seconds no task is longer than 50 ms and React commits nothing until the drag ends.
// =============================================================================================

test("compare: the rail's Compare and its key show the original with the render; dragging the divider for two seconds runs no task over 50 ms, and React commits nothing until the drag ends", async ({ page, request }) => {
  const { project } = await seed(request, "Compare", [["from-above.jpg", ABOVE_BYTES]], 1);
  await page.addInitScript(() => {
    const tasks: { start: number; duration: number }[] = [];
    (window as unknown as { __longTasks: typeof tasks }).__longTasks = tasks;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) tasks.push({ start: entry.startTime, duration: entry.duration });
    }).observe({ type: "longtask", buffered: true });

    // Commits of the app's React root, through the hook React offers its developer tools. Roots
    // that do not hold the page's main region (the development overlay) are not counted.
    const record = { counting: false, commits: 0 };
    (window as unknown as { __commits: typeof record }).__commits = record;
    const renderers = new Map<number, unknown>();
    (window as unknown as { __REACT_DEVTOOLS_GLOBAL_HOOK__: unknown }).__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      renderers,
      supportsFiber: true,
      isDisabled: false,
      inject(renderer: unknown) {
        const id = renderers.size + 1;
        renderers.set(id, renderer);
        return id;
      },
      checkDCE() {},
      onScheduleFiberRoot() {},
      onCommitFiberUnmount() {},
      onPostCommitFiberRoot() {},
      onCommitFiberRoot(_id: number, root: { containerInfo?: { contains?: (node: Node) => boolean } }) {
        if (!record.counting) return;
        const main = document.querySelector("main");
        if (main && root.containerInfo?.contains?.(main)) record.commits += 1;
      },
    };
  });
  await openOneView(page, project.url, ABOVE);
  await loaded(renderImage(page));

  const key = await toolKey(/^compare\b/i);
  await railTool(page, /^Compare\b/).click();
  await loaded(originalImage(page));
  await expect(renderImage(page), "the render stays in the frame with the original").toBeVisible();
  await pressKey(page, key);
  await expect(originalImage(page), "its key turns compare off").toBeHidden();
  await pressKey(page, key);
  await loaded(originalImage(page));

  const handle = (await divider(page).boundingBox())!;
  const frame = (await renderImage(page).boundingBox())!;
  const y = frame.y + frame.height / 2;
  const start = handle.x + handle.width / 2;
  await page.mouse.move(start, y);
  await page.mouse.down();
  await page.mouse.move(start - 4, y);
  await nextFrames(page);
  const since = await page.evaluate(() => {
    (window as unknown as { __commits: { counting: boolean } }).__commits.counting = true;
    return performance.now();
  });
  const [left, right] = [frame.x + frame.width * 0.2, frame.x + frame.width * 0.8];
  let x = start - 4;
  let step = -6;
  const until = Date.now() + 2_000;
  while (Date.now() < until) {
    x += step;
    if (x <= left || x >= right) step = -step;
    await page.mouse.move(x, y);
  }
  await nextFrames(page);
  const during = await page.evaluate((from) => {
    const commits = (window as unknown as { __commits: { counting: boolean; commits: number } }).__commits;
    commits.counting = false;
    const tasks = (window as unknown as { __longTasks: { start: number; duration: number }[] }).__longTasks;
    return { commits: commits.commits, long: tasks.filter((task) => task.start >= from && task.duration > 50).map((task) => Math.round(task.duration)) };
  }, since);
  await page.mouse.up();

  expect(during.long, "tasks longer than 50 ms while dragging (ms)").toEqual([]);
  expect(during.commits, "React commits while dragging").toBe(0);
});

// =============================================================================================
// Criterion: "Download 4K" states its price before the click, and no request for a 4K file is
// made by opening, zooming or comparing a version that has none. Scope: the 4K file is loaded only
// when the user zooms past the working-size copy, and only if it already exists.
// =============================================================================================

test("4K: Download 4K gives its price before the click; opening, zooming and comparing a version without a 4K file requests none and makes none; the 4K file that exists loads only once zoomed in", async ({ page, request }) => {
  const { project, state } = await seed(request, "4K", [["from-above.jpg", ABOVE_BYTES]], 2);
  const [first, second] = rendersOf(state, inputNamed(state, "from-above.jpg"));
  const hires = await make4k(request, project.id, first!); // the newest, chosen version has none
  const upscales = (await stateOf(request, project.id)).jobs.filter((job) => job.type === "render.upscale").length;
  const log: { method: string; url: string }[] = [];
  page.on("request", (sent) => log.push({ method: sent.method(), url: decodeURIComponent(sent.url()) }));

  await openOneView(page, project.url, ABOVE);
  await showsVersion(page, second!);
  const priced = /Download 4K.*\$\s?\d/i;
  await expect(canvas(page).getByRole("button", { name: priced }).or(canvas(page).getByRole("link", { name: priced })).first(), "Download 4K gives its price before the click").toBeVisible();

  const [zoomIn, zoomOut, fit, compare] = [await toolKey(/^zoom in\b/i), await toolKey(/^zoom out\b/i), await toolKey(/^(zoom to )?fit\b/i), await toolKey(/^compare\b/i)];
  for (let step = 0; step < 12; step++) await pressKey(page, zoomIn);
  await page.waitForTimeout(800);
  await pressKey(page, zoomOut);
  await pressKey(page, fit);
  await railTool(page, /^Zoom in\b/i).click();
  await railTool(page, /^(Zoom to )?Fit\b/i).click();
  await pressKey(page, compare);
  await loaded(originalImage(page));
  await pressKey(page, zoomIn);
  await pressKey(page, zoomIn);
  await page.waitForTimeout(800);
  await pressKey(page, compare);
  await pressKey(page, fit);
  await page.waitForTimeout(500);
  expect(log.filter((sent) => FOUR_K_FILE.test(sent.url)).map((sent) => sent.url), "requests for a 4K file").toEqual([]);
  expect(log.filter((sent) => sent.method !== "GET" && sent.url.includes(`/api/projects/${project.id}/renders`)).map((sent) => sent.url), "requests that make a 4K file").toEqual([]);
  expect((await stateOf(request, project.id)).jobs.filter((job) => job.type === "render.upscale").length, "no 4K file was made").toBe(upscales);

  // The version that has a 4K file: fitted, the 4K file is not loaded; zoomed all the way in, it is.
  await versionControl(page, 1).click();
  await showsVersion(page, first!);
  await page.waitForTimeout(800);
  expect(log.filter((sent) => sent.url.includes(stem(hires))).map((sent) => sent.url), "fitted, no 4K file is loaded").toEqual([]);
  for (let step = 0; step < 12; step++) await pressKey(page, zoomIn);
  await expect.poll(() => log.filter((sent) => sent.url.includes(stem(hires))).length, { message: "zoomed in, the 4K file that exists is loaded" }).toBeGreaterThan(0);
});

// =============================================================================================
// Criterion: the composer shows the view and version chip in One view and not in All views;
// removing it applies to the next message only. With the unit tests of the chat route
// (test/chat-context.test.ts): the message tells the assistant the view and version, and the
// user's text is stored and shown unchanged.
// =============================================================================================

test("assistant: the chip is there in One view, not in All views; removed, it is left off the next message only; a message sent with it names the version shown, and the user's text is stored and shown as typed", async ({ page, request }) => {
  const { project, first, second } = await seedTwoVersions(request, "Chip");
  await openRender(page, project.url);
  await expect(removeChip(page), "no chip in All views").toBeHidden();
  await openControl(tile(page, ABOVE), ABOVE).click();
  await inOneView(page, ABOVE);
  await showsVersion(page, first);
  await expect(removeChip(page), "the chip in One view").toBeVisible();

  const send = async (text: string) => {
    await expect(assistant(page).getByRole("button", { name: "Send" }), "the assistant is ready for a message").toBeVisible();
    await messageBox(page).fill(text);
    const posted = page.waitForRequest((sent) => sent.method() === "POST" && new URL(sent.url()).pathname === `/api/projects/${project.id}/chat`);
    await messageBox(page).press("Enter");
    const body = (await posted).postDataJSON() as { text: string; about?: { render?: string } | null };
    await agentIdle(request, project.id);
    return body;
  };

  await removeChip(page).click();
  await expect(removeChip(page)).toBeHidden();
  const without = await send("Is the light right?");
  expect(without.text).toBe("Is the light right?");
  expect(without.about ?? null, "sent without the chip, the message is about nothing in particular").toBeNull();

  await expect(removeChip(page), "for the next message the chip is back").toBeVisible();
  const withChip = await send("Make the garage door white.");
  expect(withChip.text, "the user's text is sent as typed").toBe("Make the garage door white.");
  expect(withChip.about?.render, "the message names the version shown").toBe(first.relPath);

  await versionControl(page, 2).click();
  await showsVersion(page, second);
  const followed = await send("And this one?");
  expect(followed.about?.render, "the chip follows the version shown").toBe(second.relPath);

  await expect(assistant(page).getByText("Make the garage door white.", { exact: true }), "the transcript shows the text as typed").toBeVisible();
  await expect(assistant(page), "and nothing of what was added for the assistant").not.toContainText(first.relPath);
  const stored = (await stateOf(request, project.id)).messages.filter((message) => message.role === "user").map((message) => message.data.text);
  expect(stored.slice(-3)).toEqual(["Is the light right?", "Make the garage door white.", "And this one?"]);
});

// =============================================================================================
// Criterion: the old viewer dialog is gone: no render opens in a dialog anywhere in the app. A
// render opened from the transcript is looked at in One view. (Issue #61 replaced Deliver's
// "Open" of a rendered row with "Download 4K" in the row; Deliver's "Open in Render" of a view
// without a render is tested in e2e/deliver.spec.ts.)
// =============================================================================================

test("no dialog: a render chosen in the transcript opens in One view; the tiles, the switch, the views panel and Compare never open a dialog", async ({ page, request }) => {
  const { project, view, first, second } = await seedTwoVersions(request, "No viewer dialog");
  const noDialog = async (where: string) => {
    await page.waitForTimeout(600);
    await expect(page.getByRole("dialog"), `${where}: a dialog opened`).toHaveCount(0);
  };

  // The transcript holds both renders the assistant made; the first is version 1.
  await choose(request, project.id, second);
  await openRender(page, project.url);
  await assistant(page).getByRole("button").filter({ has: page.locator("img") }).first().click();
  await inOneView(page, ABOVE);
  await showsVersion(page, first);
  await expect(page).toHaveURL(inAddress(view));

  await openRender(page, project.url);
  await pressKey(page, await toolKey(/^compare\b/i));
  await noDialog("the rail's Compare key in All views");
  await openRender(page, project.url);
  await railTool(page, /^Compare\b/).click({ force: true });
  await noDialog("the rail's Compare in All views");
  await openRender(page, project.url);
  await openControl(tile(page, ABOVE), ABOVE).click();
  await noDialog("a tile");
  await renderImage(page).click();
  await noDialog("the render in One view");
  await railTool(page, /^Compare\b/).click();
  await noDialog("Compare in One view");
});

// =============================================================================================
// Criterion: a view without a render opened here shows its original and no version strip,
// compare tool or download that would do nothing; also while its first render runs or after it
// failed.
// =============================================================================================

test("no render: a view without a render, also while its first render runs and after it failed, shows its original, and no control in it compares, downloads or chooses anything", async ({ page, request }) => {
  const { project } = await seed(request, "One view, no render", [["street-side.jpg", STREET_BYTES]], 1);
  const garden = await upload(request, project.id, "garden-side.jpg", STREET_BYTES);
  const downloads: string[] = [];
  page.on("download", (download) => downloads.push(download.url()));
  const log: { method: string; url: string }[] = [];
  page.on("request", (sent) => log.push({ method: sent.method(), url: sent.url() }));
  await openOneView(page, project.url, GARDEN);

  const job = (fields: Record<string, unknown>) => ({
    type: "job.updated",
    job: { id: "job-first-render", projectId: project.id, type: "render.view", payload: { source: garden.relPath, label: "garden-side" }, result: null, error: null, message: "", progress: 0, createdAt: Date.now(), startedAt: Date.now(), finishedAt: null, ...fields },
  });
  for (const state of ["not rendered", "rendering", "failed"] as const) {
    if (state === "rendering") await deliver(page, job({ status: "running", progress: 0.4 }));
    if (state === "failed") await deliver(page, job({ status: "failed", error: "Input buffer contains unsupported image format", finishedAt: Date.now() }));

    const images = canvas(page).locator("img").filter({ visible: true });
    await expect.poll(() => images.evaluateAll((all) => all.map((img) => decodeURIComponent((img as HTMLImageElement).currentSrc || (img as HTMLImageElement).src))), { message: `${state}: the view's original is shown` })
      .toEqual(expect.arrayContaining([expect.stringContaining(`${stem(garden.relPath)}.`)]));
    await expect(canvas(page).getByRole("button", { name: /4K|use this version|download/i }), `${state}: a control that needs a render`).toHaveCount(0);
    await expect(canvas(page).getByRole("link", { name: /download/i }), `${state}: a download that needs a render`).toHaveCount(0);
    await expect(strip(page), `${state}: versions to choose from`).toHaveCount(0);

    for (const name of [/^Compare\b/, /^Download\b/]) {
      const button = railTool(page, name);
      if (await button.count()) await button.click({ force: true });
    }
    await pressKey(page, await toolKey(/^compare\b/i));
    await pressKey(page, await toolKey(/^download\b/i));
    await page.waitForTimeout(800);
    await expect(divider(page), `${state}: compare did not open`).toHaveCount(0);
    expect(downloads, `${state}: nothing was saved`).toEqual([]);
    expect(log.filter((sent) => sent.method !== "GET" && sent.url.includes("/renders")), `${state}: nothing was asked of the server`).toEqual([]);
  }
});
