// Issue #60: Render, one view. A view is looked at on the canvas itself, not in a dialog: its render
// as large as the canvas allows, the original and the render in one frame with a divider to drag,
// the versions in a strip underneath, zoom, the downloads, and a chip in the assistant's composer
// saying which view and version a message is about.
//
// What these tests rely on in the page (the contract of One view):
// - One view is opened from Render by choosing a view's tile, by the "One view" option of the
//   switch in the heading, and by choosing a view in the views panel. It is shown in the canvas (the
//   page's main region); no dialog opens. The address keeps phase=render and view=<the view's id>
//   (as All views does), and holds which version is shown, so a reload and the same address in
//   another tab show the same image; the names of the other parameters are free.
// - In One view the canvas has no grid of tiles (no list named "... views"). It has a heading that
//   holds the view's name (its file name), the text "Version n of m" and the shown file's size as
//   "<width> × <height>" above the image, and the All views / One view switch with One view chosen.
// - The render shown is an img whose accessible name starts with "Render"; its file is the shown
//   version's (its working-size copy or a thumbnail of it). The original is an img whose accessible
//   name starts with "Original".
// - Under the image: the dimension line, the text "<width> px", and the versions strip, a list
//   whose accessible name contains "versions". It has one item per version, oldest first, each with
//   a button or link whose name holds "Version n". The shown version's control is marked (aria-current,
//   aria-pressed or aria-selected); the chosen version's item says "chosen" (in its text, or in its
//   control's aria-label); a version with a 4K file says "4K". "Use this version" (a button in the
//   canvas) is offered while the shown version is not the chosen one.
// - Compare is the rail's "Compare with the original" tool and its key. In compare the original and
//   the render share one frame, labelled "Original" and "Render", and the divider is a slider (role
//   slider) whose name mentions the original, with aria-valuenow, aria-valuemin and aria-valuemax.
// - Zoom: the rail's "Zoom in", "Zoom out" and "Fit" tools and their keys (lib/phases.ts; unit test
//   test/one-view-tools.test.ts). When zoomed, dragging the image pans it.
// - Downloads: in the canvas a "Download" link or button (the working-size file of the shown
//   version) and "Download 4K" with its price ("$0.11") before the click; the rail's Download tool
//   saves the shown version too.
// - Keys: left and right arrows move through the versions, up and down arrows to the previous and
//   next view of the views panel; none of them act while the user types in a field, and the left
//   and right arrows move the divider while it has the focus.
// - The assistant's composer (the form of the "Assistant" column) shows a chip with the view's name
//   and "version n" while One view is open, with a button whose name starts with "Remove". A message
//   sent with the chip posts { text, about: { render: <the shown version's relPath> } } to the chat
//   route (unit test: test/chat-context.test.ts); without it, no `about`.
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { expect, pngSize, sampleViewPath, seedProject, test } from "./support/harness.ts";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
// sharp is a dependency of @renderism/render; the web app does not depend on it directly.
const sharp: any = createRequire(join(repoRoot, "packages/render/package.json"))("sharp");
/** The shell's tools (lib/phases.ts), loaded per test so a missing export fails the test, not the file. */
const phases = () => import("../lib/phases.ts");

type StateInput = { id: string; kind: string; filename: string; relPath: string; width?: number | null; height?: number | null };
type StateArtifact = { id: string; kind: string; relPath: string; label: string; meta: Record<string, unknown>; createdAt: number };
type StateMessage = { role: string; kind: string; data: { text?: string } };
type StateJob = { id: string; type: string; status: string };
type ProjectState = { inputs: StateInput[]; artifacts: StateArtifact[]; jobs: StateJob[]; messages: StateMessage[]; agent: { running: boolean } };
type Box = { x: number; y: number; width: number; height: number };

const STREET_BYTES = readFileSync(sampleViewPath("street-side.jpg"));
const ABOVE_BYTES = readFileSync(sampleViewPath("from-above.jpg"));
const STREET = /street.side/i;
const ABOVE = /from.above/i;
const GARDEN = /garden.side/i;
/** A view name of 60 characters, as modelling programs export them: no space to break at. */
const LONG_NAME = "Strassenansicht_Nordwest_Hauptfassade_mit_Vordach_Vari_B.jpg";
const BLUE = "#1f3fd0";
const RED = "#d03a1f";
const FOUR_K_FILE = /\.4k\.png/i;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const versionOf = (n: number, m: number) => new RegExp(`Version\\s+${n}\\s+of\\s+${m}\\b`);
const projectFolder = (projectId: string) => join(process.env.RENDERISM_E2E_DIR ?? "", "data", "projects", projectId);
/** A file's path without its extension: what the addresses of it and of its thumbnails contain. */
const stem = (relPath: string) => relPath.replace(/\.[^./]+$/, "");
const show = (box: Box | null) => (box ? `${Math.round(box.x)},${Math.round(box.y)} ${Math.round(box.width)} x ${Math.round(box.height)}` : "none");
const sameBox = (a: Box, b: Box, tolerance = 1) =>
  Math.abs(a.x - b.x) <= tolerance && Math.abs(a.y - b.y) <= tolerance && Math.abs(a.width - b.width) <= tolerance && Math.abs(a.height - b.height) <= tolerance;
const overlaps = (a: Box, b: Box) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;

// ---------------------------------------------------------------------------------------------
// Locators
// ---------------------------------------------------------------------------------------------

const canvas = (page: Page) => page.getByRole("main");
const grid = (page: Page) => canvas(page).getByRole("list", { name: /\bviews\b/i });
const tile = (page: Page, name: RegExp) => grid(page).getByRole("listitem").filter({ hasText: name });
const openControl = (scope: Locator, name: RegExp) => scope.getByRole("link", { name }).or(scope.getByRole("button", { name })).first();
const viewsPanel = (page: Page) => page.getByRole("region", { name: /^Views/ }).or(page.getByRole("complementary", { name: /^Views/ }));
const viewItem = (page: Page, name: RegExp) => viewsPanel(page).getByRole("link", { name }).or(viewsPanel(page).getByRole("button", { name }));
/** The heading that names the view open in One view. */
const viewHeading = (page: Page, name: RegExp) => canvas(page).getByRole("heading", { name }).first();
const rail = (page: Page) => page.getByRole("toolbar");
const railTool = (page: Page, name: RegExp) => rail(page).getByRole("button", { name });
const assistant = (page: Page) => page.getByRole("complementary", { name: "Assistant" });
const composer = (page: Page) => assistant(page).locator("form");
const messageBox = (page: Page) => page.getByRole("textbox", { name: "Message to the agent" });
const removeChip = (page: Page) => composer(page).getByRole("button", { name: /^remove\b/i });
const renderImage = (page: Page) => canvas(page).getByRole("img", { name: /^Render\b/ }).filter({ visible: true }).first();
const originalImage = (page: Page) => canvas(page).getByRole("img", { name: /^Original\b/ }).filter({ visible: true }).first();
const strip = (page: Page) => canvas(page).getByRole("list", { name: /versions/i });
const stripItems = (page: Page) => strip(page).getByRole("listitem");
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
const download4k = (page: Page) => canvas(page).getByRole("button", { name: /Download 4K/i }).or(canvas(page).getByRole("link", { name: /Download 4K/i })).first();
const downloadWorking = (page: Page) =>
  canvas(page).getByRole("link", { name: /^Download(?!.*4K)/i }).or(canvas(page).getByRole("button", { name: /^Download(?!.*4K)/i })).first();

/** Whether a control is announced as the current one (aria-current, aria-selected, aria-pressed or aria-checked). */
const isMarked = (item: Locator) =>
  item.evaluate((element) => {
    const current = element.getAttribute("aria-current");
    return (current !== null && current !== "false") || ["aria-selected", "aria-pressed", "aria-checked"].some((name) => element.getAttribute(name) === "true");
  });
/** Everything an item says, to a sighted user and to a screen reader: its text, and the names and tooltips inside it. */
const saysOf = (item: Locator) =>
  item.evaluate((element) =>
    [element.textContent ?? "", ...[element, ...element.querySelectorAll("*")].map((e) => e.getAttribute("aria-label") ?? "")].join(" "),
  );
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

/**
 * A project with the given views (name and bytes, in this order), each rendered `versions` times
 * by the stand-in agent.
 */
async function seed(request: APIRequestContext, title: string, views: [string, Buffer][], versions: number) {
  const project = await seedProject(request, { title });
  for (const [name, bytes] of views) await upload(request, project.id, name, bytes);
  let state = await stateOf(request, project.id);
  for (let round = 1; round <= versions; round++) state = await renderAll(request, project.id, views.length * round);
  return { project, state };
}

/** The view from above with two versions; the first, not the newest, is the chosen one. */
async function seedTwoVersions(request: APIRequestContext, title: string) {
  const { project, state: seeded } = await seed(request, title, [["from-above.jpg", ABOVE_BYTES]], 2);
  const view = inputNamed(seeded, "from-above.jpg");
  const [first, second] = rendersOf(seeded, view);
  await choose(request, project.id, first!);
  return { project, view, first: first!, second: second! };
}
async function choose(request: APIRequestContext, projectId: string, render: StateArtifact) {
  const chosen = await request.patch(`/api/projects/${projectId}/renders`, { data: { render: render.relPath } });
  expect(chosen.ok(), await chosen.text()).toBe(true);
}
/** Make the 4K file of a render, as "Download 4K" does (free here: the image model is the stand-in). */
async function make4k(request: APIRequestContext, projectId: string, render: StateArtifact): Promise<string> {
  const made = await request.post(`/api/projects/${projectId}/renders`, { data: { render: render.relPath } });
  expect(made.ok(), await made.text()).toBe(true);
  return ((await made.json()) as { hires: { relPath: string } }).hires.relPath;
}

const solidJpeg = (width: number, height: number, color: string): Promise<Buffer> => sharp({ create: { width, height, channels: 3, background: color } }).jpeg().toBuffer();
/** Give a render's files (the working-size PNG and its browser copy) one solid colour; returns the PNG. */
async function paint(projectId: string, render: StateArtifact, color: string): Promise<Buffer> {
  const width = Number(render.meta.width);
  const height = Number(render.meta.height);
  const png: Buffer = await sharp({ create: { width, height, channels: 3, background: color } }).png().toBuffer();
  writeFileSync(join(projectFolder(projectId), render.relPath), png);
  writeFileSync(join(projectFolder(projectId), String(render.meta.web ?? render.relPath.replace(/\.png$/, ".web.jpg"))), await solidJpeg(width, height, color));
  return png;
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
/** Take the focus off anything, so keys go to the page. */
const blur = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

async function openRender(page: Page, url: string) {
  await trackEventStreams(page);
  await page.goto(`${url}?phase=render`);
  await expect(canvas(page).getByRole("heading", { name: "Render", exact: true })).toBeVisible();
  await ready(page);
}
/** Open Render on All views and choose the view's tile. */
async function openOneView(page: Page, url: string, name: RegExp) {
  await openRender(page, url);
  await openControl(tile(page, name), name).click();
  await expect(viewHeading(page, name)).toBeVisible();
}
/** One view of the view named `name` is on the canvas: its heading, no tiles, no dialog. */
async function inOneView(page: Page, name: RegExp) {
  await expect(viewHeading(page, name), "the view's name is the canvas's heading").toBeVisible();
  await expect(grid(page), "the grid of all views is not shown").toHaveCount(0);
  await expect(page.getByRole("dialog"), "nothing opens in a dialog").toHaveCount(0);
}
/** The render on the canvas shows this version's file. */
async function showsVersion(page: Page, render: StateArtifact) {
  await expect.poll(() => fileOf(renderImage(page)), { message: `the canvas shows ${render.relPath}` }).toContain(`${stem(render.relPath)}.`);
  await loaded(renderImage(page));
}
async function boxOf(locator: Locator, what: string): Promise<Box> {
  const box = await locator.boundingBox();
  expect(box, `${what} is on the page`).not.toBeNull();
  return box!;
}
/** The rail tool whose name matches, and its key. */
async function toolKey(pattern: RegExp): Promise<string> {
  const { phaseTools } = await phases();
  const tool = phaseTools("render").find((candidate) => pattern.test(candidate.name));
  expect(tool, `the Render rail has a tool matching ${pattern}`).toBeTruthy();
  return tool!.shortcut;
}
/** Press a key with the focus on the page: a named key ("ArrowDown") as that key, a character ("+", "c") as typed. */
async function pressKey(page: Page, key: string) {
  await blur(page);
  if (key.length > 1) await page.keyboard.press(key);
  else await page.keyboard.type(key);
  await nextFrames(page);
}
/** The divider's position as a fraction of its range, from its aria values. */
const sliderFraction = (slider: Locator) =>
  slider.evaluate((element) => {
    const read = (name: string, fallback: number) => {
      const value = element.getAttribute(name) ?? (element instanceof HTMLInputElement ? (name === "aria-valuenow" ? element.value : name === "aria-valuemin" ? element.min : element.max) : null);
      return value === null || value === "" ? fallback : Number(value);
    };
    const min = read("aria-valuemin", 0);
    const max = read("aria-valuemax", 100);
    return (read("aria-valuenow", Number.NaN) - min) / (max - min);
  });

/**
 * Where, across the frame, the picture changes from one of the two painted colours to the other:
 * the divider's position in page pixels, or null when there is not exactly one change. Read from a
 * screenshot of one row of the frame, at 40 % of its height (clear of corner labels and a handle).
 */
async function dividerAt(page: Page, frame: Box): Promise<number | null> {
  const clip = { x: Math.round(frame.x), y: Math.round(frame.y + frame.height * 0.4), width: Math.round(frame.width), height: 1 };
  const shot = await page.screenshot({ clip });
  const { data, info } = (await sharp(shot).raw().toBuffer({ resolveWithObject: true })) as { data: Buffer; info: { width: number; channels: number } };
  const scale = info.width / clip.width;
  let last: { kind: "blue" | "red"; x: number } | null = null;
  const changes: number[] = [];
  for (let x = 0; x < info.width; x++) {
    const [r, b] = [data[x * info.channels]!, data[x * info.channels + 2]!];
    const kind = b > r + 80 ? "blue" : r > b + 80 ? "red" : null;
    if (!kind) continue;
    if (last && last.kind !== kind) changes.push((last.x + x) / 2);
    last = { kind, x };
  }
  return changes.length === 1 ? clip.x + changes[0]! / scale : null;
}

/** A blue view whose render is painted red, in compare: the divider can be found in a screenshot. */
async function seedPaintedCompare(request: APIRequestContext, title: string) {
  const { project, state } = await seed(request, title, [["blue-view.jpg", await solidJpeg(1480, 740, BLUE)]], 1);
  const view = inputNamed(state, "blue-view.jpg");
  const [render] = rendersOf(state, view);
  await paint(project.id, render!, RED);
  return { project, view, render: render! };
}
async function openCompare(page: Page, url: string) {
  await openOneView(page, url, /blue.view/i);
  await railTool(page, /^Compare\b/).click();
  await expect(divider(page)).toHaveCount(1);
  await loaded(originalImage(page));
  await loaded(renderImage(page));
  await nextFrames(page);
  return boxOf(renderImage(page), "the frame");
}

// =============================================================================================
// Criterion: opening a view in Render shows its chosen version on the canvas, not in a dialog;
// the address holds the view and the version; a reload shows the same image.
// =============================================================================================

test("open: choosing a view's tile shows its chosen version on the canvas, not in a dialog, with its name, \"Version n of m\" and its size above it", async ({ page, request }) => {
  const { project, view, first, second } = await seedTwoVersions(request, "One view opens");
  await openOneView(page, project.url, ABOVE);
  await inOneView(page, ABOVE);
  await showsVersion(page, first);
  expect(await fileOf(renderImage(page)), "not the newer version").not.toContain(`${stem(second.relPath)}.`);
  await expect(page).toHaveURL(new RegExp(`[?&]view=${view.id}(&|$)`));

  const image = await boxOf(renderImage(page), "the render");
  for (const [what, text] of [
    ['"Version 1 of 2"', versionOf(1, 2)],
    ["the size in pixels", new RegExp(`${first.meta.width}\\s*[×x]\\s*${first.meta.height}`)],
  ] as const) {
    const element = canvas(page).getByText(text).first();
    await expect(element, what).toBeVisible();
    expect((await boxOf(element, what)).y, `${what} is above the image`).toBeLessThan(image.y);
  }
  expect((await boxOf(viewHeading(page, ABOVE), "the heading")).y).toBeLessThan(image.y);
});

test("open: the render is as large as the canvas allows, at its own proportions, with square corners", async ({ page, request }) => {
  const { project, first } = await seedTwoVersions(request, "One view size");
  await openOneView(page, project.url, ABOVE);
  await showsVersion(page, first);
  const image = await boxOf(renderImage(page), "the render");
  const column = await boxOf(canvas(page), "the canvas");
  const ratio = Number(first.meta.width) / Number(first.meta.height);
  expect(Math.abs(image.width / image.height - ratio) / ratio, `the render (${show(image)}) keeps the proportions ${first.meta.width} x ${first.meta.height}`).toBeLessThan(0.015);
  expect(image.width, `the render (${show(image)}) uses the canvas (${show(column)})`).toBeGreaterThan(column.width * 0.7);
  const rounded = await renderImage(page).evaluate((img) => {
    const box = img.getBoundingClientRect();
    const found: string[] = [];
    for (let element: Element | null = img; element && element.tagName !== "MAIN"; element = element.parentElement) {
      const style = getComputedStyle(element);
      const own = element === img;
      const clips = own || /hidden|clip/.test(style.overflow);
      const frame = element.getBoundingClientRect();
      const same = Math.abs(frame.left - box.left) < 2 && Math.abs(frame.right - box.right) < 2 && Math.abs(frame.top - box.top) < 2 && Math.abs(frame.bottom - box.bottom) < 2;
      if (clips && same && parseFloat(style.borderTopLeftRadius) > 0) found.push(`${element.tagName.toLowerCase()} ${style.borderRadius}`);
    }
    return found;
  });
  expect(rounded, "nothing rounds the corners of the render").toEqual([]);
});

test("open: the address holds the view and the version: a reload, and the same address in another tab, show the same image, also after another version is chosen", async ({ page, request }) => {
  const { project, view, first, second } = await seedTwoVersions(request, "One view address");
  await openOneView(page, project.url, ABOVE);
  await showsVersion(page, first);
  const opened = page.url();

  // Another version becomes the chosen one elsewhere: the address still names the version that was shown.
  await choose(request, project.id, second);
  const tab = await page.context().newPage();
  await tab.goto(opened);
  await inOneView(tab, ABOVE);
  await showsVersion(tab, first);
  await tab.close();

  // Showing the other version and reloading shows that version.
  await versionControl(page, 2).click();
  await showsVersion(page, second);
  await expect(page).toHaveURL(new RegExp(`[?&]view=${view.id}(&|$)`));
  await page.reload();
  await inOneView(page, ABOVE);
  await showsVersion(page, second);
  await expect(canvas(page).getByText(versionOf(2, 2)).first()).toBeVisible();
});

test('open: "One view" in the heading and the views panel open the same canvas, and the switch then shows One view as chosen', async ({ page, request }) => {
  const { project, state } = await seed(request, "One view entries", [["street-side.jpg", STREET_BYTES], ["from-above.jpg", ABOVE_BYTES]], 1);
  const above = inputNamed(state, "from-above.jpg");
  await openRender(page, project.url);
  await viewItem(page, ABOVE).click();
  await inOneView(page, ABOVE);
  await showsVersion(page, rendersOf(state, above)[0]!);
  await expect.poll(() => isMarked(switchOption(page, "One view")), { message: "One view is the option shown as chosen" }).toBe(true);
  expect(await isMarked(switchOption(page, "All views"))).toBe(false);

  await switchOption(page, "All views").click();
  await expect(grid(page)).toBeVisible();
  await switchOption(page, "One view").click();
  await inOneView(page, ABOVE);
});

// =============================================================================================
// Criterion: compare shows the original and the render in one frame; the divider follows the
// pointer and the left and right arrow keys when it has focus; while dragging for two seconds no
// task is longer than 50 ms and React commits nothing until the drag ends.
// =============================================================================================

test('compare: the rail\'s Compare and its key put the original and the render in one frame, labelled "Original" and "Render", with a divider', async ({ page, request }) => {
  const { project } = await seedPaintedCompare(request, "Compare frame");
  const frame = await openCompare(page, project.url);
  const original = await boxOf(originalImage(page), "the original");
  const inFrame = original.x >= frame.x - 1 && original.x + original.width <= frame.x + frame.width + 1 && Math.abs(original.y - frame.y) <= 1 && Math.abs(original.height - frame.height) <= 1;
  expect(inFrame, `the original (${show(original)}) and the render (${show(frame)}) share one frame`).toBe(true);
  for (const label of ["Original", "Render"]) {
    const labels = canvas(page).getByText(label, { exact: true }).filter({ visible: true });
    await expect(labels.first(), `the label "${label}"`).toBeVisible();
    const onFrame = [];
    for (const element of await labels.all()) {
      const box = await element.boundingBox();
      if (box && box.x >= frame.x - 0.5 && box.x + box.width <= frame.x + frame.width + 0.5 && box.y >= frame.y - 0.5 && box.y + box.height <= frame.y + frame.height + 0.5) onFrame.push(box);
    }
    expect(onFrame.length, `"${label}" is written on the frame`).toBeGreaterThan(0);
  }
  const at = await dividerAt(page, frame);
  expect(at, "both pictures are seen in the frame, side by side, with one divider between them").not.toBeNull();

  // The key does the same as the rail's button: off, then on again.
  const key = await toolKey(/^compare\b/i);
  await pressKey(page, key);
  await expect(divider(page), "compare is turned off by its key").toHaveCount(0);
  await pressKey(page, key);
  await expect(divider(page), "and on again").toHaveCount(1);
});

test("compare: the divider follows the pointer while dragging, stays where it is let go, and stops at the edges of the frame", async ({ page, request }) => {
  const { project } = await seedPaintedCompare(request, "Compare drag");
  const frame = await openCompare(page, project.url);
  const start = await dividerAt(page, frame);
  expect(start, "the divider is found").not.toBeNull();
  const y = frame.y + frame.height / 2;

  await page.mouse.move(start!, y);
  await page.mouse.down();
  const target = frame.x + frame.width * 0.25;
  await page.mouse.move(target, y, { steps: 12 });
  await nextFrames(page);
  const during = await dividerAt(page, frame);
  expect(during, "the divider is found while dragging").not.toBeNull();
  expect(Math.abs(during! - target), `while dragging the divider (${during}) is under the pointer (${target})`).toBeLessThanOrEqual(8);
  await page.mouse.up();
  await nextFrames(page);
  const after = await dividerAt(page, frame);
  expect(Math.abs(after! - target), `let go, the divider (${after}) stays where the pointer was (${target})`).toBeLessThanOrEqual(8);
  expect(Math.abs((await sliderFraction(divider(page))) - 0.25), "and the slider says so").toBeLessThanOrEqual(0.03);

  // Past the right edge of the frame, the divider stops at the edge: all of the original is shown.
  await page.mouse.move(after!, y);
  await page.mouse.down();
  await page.mouse.move(frame.x + frame.width + 80, y, { steps: 12 });
  await page.mouse.up();
  await expect.poll(() => sliderFraction(divider(page)), { message: "the divider is at the right edge" }).toBeGreaterThanOrEqual(0.99);
  await page.mouse.move(frame.x + frame.width - 1, y);
  await page.mouse.down();
  await page.mouse.move(frame.x - 80, y, { steps: 16 });
  await page.mouse.up();
  await expect.poll(() => sliderFraction(divider(page)), { message: "the divider is at the left edge" }).toBeLessThanOrEqual(0.01);
});

test("compare: with the divider focused, the left and right arrow keys move it, and do not change the version shown", async ({ page, request }) => {
  const { project, state } = await seed(request, "Compare keys", [["blue-view.jpg", await solidJpeg(1480, 740, BLUE)]], 2);
  const view = inputNamed(state, "blue-view.jpg");
  const versions = rendersOf(state, view);
  for (const render of versions) await paint(project.id, render, RED);
  const frame = await openCompare(page, project.url);
  await showsVersion(page, versions[1]!);
  const slider = divider(page);
  await slider.focus();
  const [fraction, at] = [await sliderFraction(slider), (await dividerAt(page, frame))!];

  for (let presses = 0; presses < 10; presses++) await page.keyboard.press("ArrowRight");
  await nextFrames(page);
  expect(await sliderFraction(slider), "ArrowRight moves the divider to the right").toBeGreaterThan(fraction);
  expect((await dividerAt(page, frame))!, "and the picture follows").toBeGreaterThan(at + 4);
  for (let presses = 0; presses < 20; presses++) await page.keyboard.press("ArrowLeft");
  await nextFrames(page);
  expect(await sliderFraction(slider), "ArrowLeft moves it to the left").toBeLessThan(fraction);
  expect((await dividerAt(page, frame))!, "and the picture follows").toBeLessThan(at - 4);

  await showsVersion(page, versions[1]!);
  await expect(canvas(page).getByText(versionOf(2, 2)).first(), "the version shown did not change").toBeVisible();
});

test("compare: dragging the divider for two seconds runs no task longer than 50 ms, and React commits nothing until the drag ends", async ({ page, request }) => {
  const { project } = await seedPaintedCompare(request, "Compare smooth");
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
  const frame = await openCompare(page, project.url);
  const start = (await dividerAt(page, frame))!;
  const y = frame.y + frame.height / 2;
  const [left, right] = [frame.x + frame.width * 0.2, frame.x + frame.width * 0.8];

  await page.mouse.move(start, y);
  await page.mouse.down();
  await page.mouse.move(start - 4, y);
  await nextFrames(page);
  const since = await page.evaluate(() => {
    (window as unknown as { __commits: { counting: boolean } }).__commits.counting = true;
    return performance.now();
  });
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
  const end = (x - frame.x) / frame.width;
  await expect.poll(() => sliderFraction(divider(page)), { message: "when the drag ends its position is kept" }).toBeCloseTo(end, 1);
});

// =============================================================================================
// Criterion: the strip lists every version in order with the chosen one marked; arrow keys and
// clicks change the shown version without the frame changing size; "Use this version" changes the
// chosen one and it is still chosen after a reload.
// =============================================================================================

test("versions: the strip lists every version in order, the shown one marked as current, the chosen one marked as chosen and the one with a 4K file marked 4K", async ({ page, request }) => {
  const { project, state } = await seed(request, "Versions strip", [["from-above.jpg", ABOVE_BYTES]], 3);
  const view = inputNamed(state, "from-above.jpg");
  const versions = rendersOf(state, view);
  await choose(request, project.id, versions[1]!);
  await make4k(request, project.id, versions[0]!);
  await openOneView(page, project.url, ABOVE);
  await showsVersion(page, versions[1]!);

  await expect(stripItems(page)).toHaveCount(3);
  for (let n = 1; n <= 3; n++) {
    const item = stripItems(page).nth(n - 1);
    await expect(item, `item ${n} is version ${n}`).toContainText(new RegExp(`\\bVersion ${n}\\b`));
    await expect(item.locator("img").first(), `item ${n} is a small picture`).toBeVisible();
    const says = await saysOf(item);
    expect(/\bchosen\b/i.test(says), `version ${n} ${n === 2 ? "is" : "is not"} marked as chosen: "${says.trim()}"`).toBe(n === 2);
    expect(/\b4K\b/.test(says), `version ${n} ${n === 1 ? "has" : "has no"} 4K file: "${says.trim()}"`).toBe(n === 1);
    expect(await isMarked(versionControl(page, n)), `version ${n} ${n === 2 ? "is" : "is not"} the one shown`).toBe(n === 2);
  }
});

test("versions: clicks and the left and right arrow keys change the shown version, and the render's box keeps its size", async ({ page, request }) => {
  const { project, state } = await seed(request, "Versions switch", [["from-above.jpg", ABOVE_BYTES]], 3);
  const versions = rendersOf(state, inputNamed(state, "from-above.jpg"));
  await choose(request, project.id, versions[1]!);
  await openOneView(page, project.url, ABOVE);
  await showsVersion(page, versions[1]!);
  const box = await boxOf(renderImage(page), "the render");
  const keeps = async (what: string) => {
    const now = await boxOf(renderImage(page), "the render");
    expect(sameBox(now, box), `${what}: the render's box (${show(now)}) is the box it had (${show(box)})`).toBe(true);
  };

  await versionControl(page, 3).click();
  await showsVersion(page, versions[2]!);
  await expect(canvas(page).getByText(versionOf(3, 3)).first()).toBeVisible();
  await expect.poll(() => isMarked(versionControl(page, 3))).toBe(true);
  await keeps("after clicking version 3");

  await pressKey(page, "ArrowLeft");
  await showsVersion(page, versions[1]!);
  await keeps("after ArrowLeft");
  await pressKey(page, "ArrowLeft");
  await showsVersion(page, versions[0]!);
  await expect(canvas(page).getByText(versionOf(1, 3)).first()).toBeVisible();
  await keeps("after ArrowLeft again");
  await pressKey(page, "ArrowRight");
  await showsVersion(page, versions[1]!);
  await keeps("after ArrowRight");
});

test('versions: "Use this version" makes the shown version the chosen one, still chosen after a reload; it is not offered for the chosen version', async ({ page, request }) => {
  const { project, first, second } = await seedTwoVersions(request, "Use this version");
  await openOneView(page, project.url, ABOVE);
  await showsVersion(page, first);
  const use = canvas(page).getByRole("button", { name: "Use this version" });
  await expect(use, "the chosen version is shown: nothing to choose").toHaveCount(0);

  await versionControl(page, 2).click();
  await showsVersion(page, second);
  await use.click();
  await expect.poll(async () => /\bchosen\b/i.test(await saysOf(stripItems(page).nth(1))), { message: "version 2 is marked as chosen" }).toBe(true);
  expect(/\bchosen\b/i.test(await saysOf(stripItems(page).nth(0))), "version 1 is no longer").toBe(false);
  await expect(use).toHaveCount(0);
  await expect.poll(async () => rendersOf(await stateOf(request, project.id), inputNamed(await stateOf(request, project.id), "from-above.jpg"))[1]!.meta.final).toBe(true);

  await page.reload();
  await inOneView(page, ABOVE);
  await expect.poll(async () => /\bchosen\b/i.test(await saysOf(stripItems(page).nth(1))), { message: "after a reload version 2 is still the chosen one" }).toBe(true);
  expect(/\bchosen\b/i.test(await saysOf(stripItems(page).nth(0)))).toBe(false);
});

// =============================================================================================
// Criterion: up and down arrow keys move to the previous and next view of the views panel, and
// the panel's marked view follows.
// =============================================================================================

test("views: the up and down arrow keys move to the previous and next view of the views panel, staying in One view, and the panel marks the view shown", async ({ page, request }) => {
  const { project, state } = await seed(request, "Views by keys", [["street-side.jpg", STREET_BYTES], ["from-above.jpg", ABOVE_BYTES], ["garden-side.jpg", STREET_BYTES]], 1);
  const [street, above, garden] = ["street-side.jpg", "from-above.jpg", "garden-side.jpg"].map((name) => inputNamed(state, name));
  await openOneView(page, project.url, ABOVE);

  const at = async (view: StateInput, name: RegExp) => {
    await inOneView(page, name);
    await showsVersion(page, rendersOf(state, view)[0]!);
    await expect(page).toHaveURL(new RegExp(`[?&]view=${view.id}(&|$)`));
    await expect.poll(() => isMarked(viewItem(page, name)), { message: `the views panel marks ${view.filename}` }).toBe(true);
  };
  await pressKey(page, "ArrowDown");
  await at(garden!, GARDEN);
  expect(await isMarked(viewItem(page, ABOVE)), "the view left behind is no longer marked").toBe(false);
  await pressKey(page, "ArrowUp");
  await at(above!, ABOVE);
  await pressKey(page, "ArrowUp");
  await at(street!, STREET);
});

test("views: choosing another view in the views panel shows it without leaving One view", async ({ page, request }) => {
  const { project, state } = await seed(request, "Views by panel", [["street-side.jpg", STREET_BYTES], ["from-above.jpg", ABOVE_BYTES]], 1);
  const street = inputNamed(state, "street-side.jpg");
  await openOneView(page, project.url, ABOVE);
  await viewItem(page, STREET).click();
  await inOneView(page, STREET);
  await showsVersion(page, rendersOf(state, street)[0]!);
  await expect(page).toHaveURL(new RegExp(`[?&]view=${street.id}(&|$)`));
});

test("keys: the arrow keys do nothing while the user types in the message box", async ({ page, request }) => {
  const { project, state } = await seed(request, "Keys while typing", [["street-side.jpg", STREET_BYTES], ["from-above.jpg", ABOVE_BYTES]], 2);
  const above = inputNamed(state, "from-above.jpg");
  await openOneView(page, project.url, ABOVE);
  const shown = rendersOf(state, above)[1]!;
  await showsVersion(page, shown);
  const address = page.url();
  await messageBox(page).click();
  await page.keyboard.type("Make the wall");
  for (const key of ["ArrowLeft", "ArrowUp", "ArrowDown", "ArrowRight"]) await page.keyboard.press(key);
  await page.waitForTimeout(500);
  expect(page.url(), "the address did not change").toBe(address);
  await inOneView(page, ABOVE);
  await showsVersion(page, shown);
  await expect(messageBox(page)).toHaveValue("Make the wall");
});

// =============================================================================================
// Criterion: "Download 4K" states its price before the click, and no request for a 4K file is
// made by opening, zooming or comparing a version that has none (network log in the test).
// =============================================================================================

test("download: Download 4K says its price before the click; opening, zooming and comparing a version without a 4K file requests no 4K file and makes none", async ({ page, request }) => {
  const { project, state } = await seed(request, "No 4K by accident", [["from-above.jpg", ABOVE_BYTES]], 2);
  const [first, second] = rendersOf(state, inputNamed(state, "from-above.jpg"));
  await make4k(request, project.id, first!); // the other version has one: nothing of it may be loaded either
  const upscales = (await stateOf(request, project.id)).jobs.filter((job) => job.type === "render.upscale").length;
  const log: { method: string; url: string }[] = [];
  page.on("request", (sent) => log.push({ method: sent.method(), url: decodeURIComponent(sent.url()) }));

  await openOneView(page, project.url, ABOVE);
  await showsVersion(page, second!);
  const button = download4k(page);
  await expect(button).toBeVisible();
  const says = `${(await button.getAttribute("aria-label")) ?? ""} ${await button.innerText()} ${(await button.getAttribute("title")) ?? ""}`;
  expect(says, "the 4K button says its price before the click").toMatch(/\$\s?\d+(\.\d{2})?/);

  const [zoomIn, zoomOut, fit, compare] = [await toolKey(/^zoom in\b/i), await toolKey(/^zoom out\b/i), await toolKey(/^(zoom to )?fit\b/i), await toolKey(/^compare\b/i)];
  for (let step = 0; step < 8; step++) await pressKey(page, zoomIn);
  await page.waitForTimeout(800);
  await pressKey(page, zoomOut);
  await pressKey(page, fit);
  await railTool(page, /^Zoom in\b/i).click();
  await railTool(page, /^(Zoom to )?Fit\b/i).click();
  await pressKey(page, compare);
  await expect(divider(page)).toHaveCount(1);
  await pressKey(page, zoomIn);
  await pressKey(page, zoomIn);
  await page.waitForTimeout(800);
  await pressKey(page, compare);
  await page.waitForTimeout(500);

  expect(log.filter((sent) => FOUR_K_FILE.test(sent.url)).map((sent) => sent.url), "requests for a 4K file").toEqual([]);
  expect(log.filter((sent) => sent.method !== "GET" && sent.url.includes(`/api/projects/${project.id}/renders`)).map((sent) => sent.url), "requests that make a 4K file").toEqual([]);
  expect((await stateOf(request, project.id)).jobs.filter((job) => job.type === "render.upscale").length, "no 4K file was made").toBe(upscales);
});

test("zoom: the 4K file of a version is loaded only once it is zoomed past what the working-size copy can show", async ({ page, request }) => {
  const { project, first } = await seedTwoVersions(request, "4K when zoomed");
  const hires = await make4k(request, project.id, first);
  const log: string[] = [];
  page.on("request", (sent) => log.push(decodeURIComponent(sent.url())));
  await openOneView(page, project.url, ABOVE);
  await showsVersion(page, first);
  const working = Number(first.meta.width);
  const fourK = () => log.filter((url) => url.includes(stem(hires)));

  const zoomIn = await toolKey(/^zoom in\b/i);
  let width = (await boxOf(renderImage(page), "the render")).width;
  expect(width, "fitted, the render is shown smaller than its working-size file").toBeLessThan(working);
  for (let step = 0; step < 16 && width <= working; step++) {
    await page.waitForTimeout(400);
    expect(fourK(), `at ${Math.round(width)} px wide, within the working-size copy (${working} px), no 4K file is loaded`).toEqual([]);
    await pressKey(page, zoomIn);
    width = (await boxOf(renderImage(page), "the render")).width;
  }
  expect(width, "zooming in goes past the working-size copy").toBeGreaterThan(working);
  await expect.poll(() => fourK().length, { message: "past the working-size copy, the 4K file that exists is loaded" }).toBeGreaterThan(0);
});

test("zoom: zoom in, zoom out and fit work from the rail and by key; dragging pans the render only while zoomed", async ({ page, request }) => {
  const { project, first } = await seedTwoVersions(request, "Zoom and pan");
  await openOneView(page, project.url, ABOVE);
  await showsVersion(page, first);
  const fitted = await boxOf(renderImage(page), "the render");
  const centre = { x: fitted.x + fitted.width / 2, y: fitted.y + fitted.height / 2 };
  const drag = async (dx: number) => {
    await page.mouse.move(centre.x, centre.y);
    await page.mouse.down();
    await page.mouse.move(centre.x + dx, centre.y, { steps: 10 });
    await page.mouse.up();
    await nextFrames(page);
  };

  await drag(-60);
  expect(sameBox(await boxOf(renderImage(page), "the render"), fitted), "fitted, a drag does not move the render").toBe(true);

  await railTool(page, /^Zoom in\b/i).click();
  await nextFrames(page);
  const once = await boxOf(renderImage(page), "the render");
  expect(once.width, "Zoom in (rail) enlarges the render").toBeGreaterThan(fitted.width * 1.05);
  await pressKey(page, await toolKey(/^zoom in\b/i));
  await pressKey(page, await toolKey(/^zoom in\b/i));
  const zoomed = await boxOf(renderImage(page), "the render");
  expect(zoomed.width, "Zoom in (key) enlarges it further").toBeGreaterThan(once.width * 1.05);

  await drag(-30);
  const panned = await boxOf(renderImage(page), "the render");
  expect(Math.abs(panned.x - (zoomed.x - 30)), `zoomed, a drag of 30 px to the left pans the render with it (${show(zoomed)} to ${show(panned)})`).toBeLessThanOrEqual(8);
  expect(Math.abs(panned.width - zoomed.width), "panning does not zoom").toBeLessThanOrEqual(1);

  await railTool(page, /^Zoom out\b/i).click();
  await nextFrames(page);
  expect((await boxOf(renderImage(page), "the render")).width, "Zoom out (rail) makes it smaller").toBeLessThan(zoomed.width / 1.05);
  await pressKey(page, await toolKey(/^zoom in\b/i));
  await pressKey(page, await toolKey(/^zoom out\b/i));
  await railTool(page, /^(Zoom to )?Fit\b/i).click();
  await nextFrames(page);
  expect(sameBox(await boxOf(renderImage(page), "the render"), fitted), "Fit (rail) brings back the fitted render").toBe(true);
  await pressKey(page, await toolKey(/^zoom in\b/i));
  await pressKey(page, await toolKey(/^(zoom to )?fit\b/i));
  expect(sameBox(await boxOf(renderImage(page), "the render"), fitted), "Fit (key) too").toBe(true);
});

// =============================================================================================
// Scope: Download in the rail and the heading saves the working-size file of the shown version;
// the dimension line under the image gives the shown file's width.
// =============================================================================================

test("download: Download in the canvas and the rail's Download save the working-size file of the version shown, not the chosen one", async ({ page, request }) => {
  const { project, first, second } = await seedTwoVersions(request, "Download the shown version");
  await paint(project.id, first, BLUE);
  const shown = await paint(project.id, second, RED);
  await openOneView(page, project.url, ABOVE);
  await versionControl(page, 2).click();
  await showsVersion(page, second);

  for (const [where, click] of [
    ["the canvas", () => downloadWorking(page).click()],
    ["the rail", () => railTool(page, /^Download\b/).click()],
  ] as const) {
    const download = page.waitForEvent("download");
    await click();
    const file = readFileSync(await (await download).path());
    expect(file.equals(shown), `Download in ${where} saves the version shown`).toBe(true);
    expect(pngSize(file).width, `at working size`).toBe(Number(second.meta.width));
  }
});

test("dimension line: the shown file's width in pixels is written under the render", async ({ page, request }) => {
  const { project, first } = await seedTwoVersions(request, "Dimension line");
  await openOneView(page, project.url, ABOVE);
  await showsVersion(page, first);
  const image = await boxOf(renderImage(page), "the render");
  const figure = canvas(page).getByText(new RegExp(`^\\s*${first.meta.width}\\s*px\\s*$`)).first();
  await expect(figure).toBeVisible();
  const box = await boxOf(figure, "the width");
  expect(box.y, `the width (${show(box)}) is under the render (${show(image)})`).toBeGreaterThanOrEqual(image.y + image.height - 1);
  expect(box.x >= image.x - 1 && box.x + box.width <= image.x + image.width + 1, "and within its width").toBe(true);
});

// =============================================================================================
// Criterion: the composer shows the view and version chip in One view and not in All views;
// removing it applies to the next message only.
// =============================================================================================

test("assistant: the composer shows the chip of the view and version in One view, and not in All views; it follows the version shown", async ({ page, request }) => {
  const { project } = await seedTwoVersions(request, "Chip");
  await openRender(page, project.url);
  await expect(removeChip(page), "no chip in All views").toHaveCount(0);
  await expect(composer(page)).not.toContainText(/version\s*\d/i);

  await openControl(tile(page, ABOVE), ABOVE).click();
  await inOneView(page, ABOVE);
  await expect(composer(page), "the chip names the view").toContainText(ABOVE);
  await expect(composer(page), "and the version").toContainText(/version\s*1\b/i);
  await expect(removeChip(page)).toHaveCount(1);

  await versionControl(page, 2).click();
  await expect(composer(page), "the chip follows the version shown").toContainText(/version\s*2\b/i);

  await switchOption(page, "All views").click();
  await expect(grid(page)).toBeVisible();
  await expect(removeChip(page), "back in All views, no chip").toHaveCount(0);
});

test("assistant: removing the chip applies to the next message only; a message sent with it says which version it is about, and the user's text is shown as typed", async ({ page, request }) => {
  const { project, first } = await seedTwoVersions(request, "Chip removed once");
  await openOneView(page, project.url, ABOVE);
  await showsVersion(page, first);
  const chatPost = () => page.waitForRequest((sent) => sent.method() === "POST" && new URL(sent.url()).pathname === `/api/projects/${project.id}/chat`);
  const send = async (text: string) => {
    await expect(assistant(page).getByRole("button", { name: "Send" }), "the assistant is ready for a message").toBeVisible();
    await messageBox(page).fill(text);
    const posted = chatPost();
    await messageBox(page).press("Enter");
    const body = (await posted).postDataJSON() as { text: string; about?: { render?: string } | null };
    await agentIdle(request, project.id);
    return body;
  };

  await removeChip(page).click();
  await expect(removeChip(page), "the chip is gone").toHaveCount(0);
  const without = await send("Is the light right?");
  expect(without.text).toBe("Is the light right?");
  expect(without.about ?? null, "a message sent without the chip is about nothing in particular").toBeNull();

  await expect(removeChip(page), "for the next message the chip is back").toHaveCount(1);
  await expect(composer(page)).toContainText(/version\s*1\b/i);
  const withChip = await send("Make the garage door white.");
  expect(withChip.text, "the user's text is sent as typed").toBe("Make the garage door white.");
  expect(withChip.about?.render, "the message names the version shown").toBe(first.relPath);

  await expect(assistant(page).getByText("Make the garage door white.", { exact: true }), "the transcript shows the text as typed").toBeVisible();
  await expect(assistant(page), "and nothing of what was added for the assistant").not.toContainText(first.relPath);
  const stored = (await stateOf(request, project.id)).messages.filter((message) => message.role === "user").map((message) => message.data.text);
  expect(stored.slice(-2)).toEqual(["Is the light right?", "Make the garage door white."]);
});

// =============================================================================================
// Criterion: a view without a render opened here shows its original and no version strip,
// compare tool or download that would do nothing.
// =============================================================================================

test("no render: a view without a render shows its original, says it is not rendered, and offers no strip, compare or download that would do nothing", async ({ page, request }) => {
  const { project } = await seed(request, "One view, no render", [["street-side.jpg", STREET_BYTES]], 1);
  const garden = await upload(request, project.id, "garden-side.jpg", STREET_BYTES);
  const downloads: string[] = [];
  page.on("download", (download) => downloads.push(download.url()));
  await openOneView(page, project.url, GARDEN);
  await inOneView(page, GARDEN);

  const original = canvas(page).locator("img").filter({ visible: true });
  await expect.poll(() => original.evaluateAll((images) => images.map((img) => decodeURIComponent((img as HTMLImageElement).currentSrc || (img as HTMLImageElement).src))), { message: "the view's original is shown" })
    .toEqual(expect.arrayContaining([expect.stringContaining(`${stem(garden.relPath)}.`)]));
  await loaded(original.first());
  await expect(canvas(page)).toContainText(/not (been |yet )?rendered/i);
  await expect(strip(page), "no versions strip").toHaveCount(0);
  await expect(canvas(page).getByRole("button", { name: /4K|use this version/i }), "no control that needs a render").toHaveCount(0);
  await expect(canvas(page).getByRole("link", { name: /download/i }), "no download in the canvas").toHaveCount(0);
  await expect(canvas(page).getByRole("button", { name: /download/i })).toHaveCount(0);

  for (const name of [/^Compare\b/, /^Download\b/]) {
    const button = railTool(page, name);
    if ((await button.count()) === 0) continue; // absent is fine
    await expect(button, `${name} in the rail says it cannot be used`).toHaveAttribute("aria-disabled", "true");
    await button.click({ force: true });
  }
  await pressKey(page, await toolKey(/^compare\b/i));
  await pressKey(page, await toolKey(/^download\b/i));
  await page.waitForTimeout(1_000);
  await expect(divider(page), "compare did not open").toHaveCount(0);
  expect(downloads, "nothing was saved").toEqual([]);
});

// =============================================================================================
// Criterion: the old viewer dialog is gone: no render opens in a dialog anywhere in the app.
// =============================================================================================

test("no dialog: no render opens in a dialog, from a tile, the switch, the views panel, the rail's Compare, the image itself, Deliver or the assistant's transcript", async ({ page, request }) => {
  const { project } = await seed(request, "No viewer dialog", [["street-side.jpg", STREET_BYTES], ["from-above.jpg", ABOVE_BYTES]], 1);
  const noDialog = async (where: string) => {
    await page.waitForTimeout(600);
    await expect(page.getByRole("dialog"), `${where}: a dialog opened`).toHaveCount(0);
    await expect(page.locator("dialog[open]"), `${where}: a dialog opened`).toHaveCount(0);
  };

  await openRender(page, project.url);
  await pressKey(page, await toolKey(/^compare\b/i));
  await noDialog("the rail's Compare key in All views");
  await openRender(page, project.url);
  await railTool(page, /^Compare\b/).click({ force: true });
  await noDialog("the rail's Compare in All views");

  await openRender(page, project.url);
  await openControl(tile(page, STREET), STREET).click();
  await noDialog("a tile");
  await renderImage(page).click();
  await noDialog("the render in One view");
  await railTool(page, /^Compare\b/).click();
  await noDialog("Compare in One view");

  await openRender(page, project.url);
  await switchOption(page, "One view").click();
  await noDialog('"One view"');

  await openRender(page, project.url);
  await viewItem(page, ABOVE).click();
  await noDialog("the views panel");

  await page.goto(`${project.url}?phase=deliver`);
  await expect(canvas(page).getByRole("heading", { name: "Deliver", exact: true })).toBeVisible();
  const opens = canvas(page).getByRole("button", { name: /\bopen\b/i });
  if ((await opens.count()) > 0) {
    await opens.first().click();
    await noDialog("Deliver");
  }

  await page.goto(`${project.url}?phase=render`);
  const pictures = assistant(page).getByRole("button").filter({ has: page.locator("img") });
  await expect(pictures.first(), "the transcript shows the renders the assistant made").toBeVisible();
  await pictures.first().click();
  await noDialog("the assistant's transcript");
});

// =============================================================================================
// Criterion: at 1280 px and 1024 px the image, the strip and the heading fit without overlap;
// with 12 versions the strip scrolls and the page does not.
// =============================================================================================

test("layout: at 1280 px and 1024 px, with 12 versions and a 60-character name, the heading, the render and the strip fit without overlap; the strip scrolls, the page does not", async ({ page, request }) => {
  test.setTimeout(420_000);
  const { project, state } = await seed(request, "Twelve versions", [[LONG_NAME, STREET_BYTES]], 12);
  const versions = rendersOf(state, inputNamed(state, LONG_NAME));
  expect(versions).toHaveLength(12);
  const name = new RegExp(escape(LONG_NAME.slice(0, 24)));

  for (const [width, height] of [[1280, 800], [1024, 768]] as const) {
    await page.setViewportSize({ width, height });
    await openOneView(page, project.url, name);
    await showsVersion(page, versions[11]!);
    await expect(stripItems(page)).toHaveCount(12);
    await page.evaluate(() => document.fonts.ready);
    await nextFrames(page);

    const scroller = await strip(page).evaluate((list) => {
      for (let element: HTMLElement | null = list as HTMLElement; element && element.tagName !== "MAIN"; element = element.parentElement) {
        if (element.scrollWidth > element.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(element).overflowX)) {
          const { x, y, width, height } = element.getBoundingClientRect();
          return { x, y, width, height };
        }
      }
      return null;
    });
    expect(scroller, `${width} px: the strip of 12 versions scrolls sideways`).not.toBeNull();

    const shown = await boxOf(versionControl(page, 12), "the version shown in the strip");
    expect(shown.x >= scroller!.x - 0.5 && shown.x + shown.width <= scroller!.x + scroller!.width + 0.5, `${width} px: the version shown (${show(shown)}) is brought into view in the strip (${show(scroller)})`).toBe(true);

    const overflow = await page.evaluate(() => {
      const main = document.querySelector("main")!;
      const root = document.documentElement;
      return { mainX: main.scrollWidth - main.clientWidth, mainY: main.scrollHeight - main.clientHeight, rootX: root.scrollWidth - root.clientWidth, rootY: root.scrollHeight - root.clientHeight };
    });
    for (const [what, by] of Object.entries(overflow)) expect(by, `${width} px: ${what} overflows by ${by} px`).toBeLessThanOrEqual(1);

    const column = await boxOf(canvas(page), "the canvas");
    const parts: [string, Box][] = [
      ["the heading", await boxOf(viewHeading(page, name), "the heading")],
      ['"Version 12 of 12"', await boxOf(canvas(page).getByText(versionOf(12, 12)).first(), '"Version 12 of 12"')],
      ["the All views / One view switch", await boxOf(switchOption(page, "One view"), "the switch")],
      ["Download 4K", await boxOf(download4k(page), "Download 4K")],
      ["the render", await boxOf(renderImage(page), "the render")],
      ["the strip", scroller!],
    ];
    for (const [what, box] of parts) {
      expect(box.x >= column.x - 0.5 && box.x + box.width <= column.x + column.width + 0.5, `${width} px: ${what} (${show(box)}) is inside the canvas (${show(column)})`).toBe(true);
      expect(box.y >= column.y - 0.5 && box.y + box.height <= column.y + column.height + 0.5, `${width} px: ${what} (${show(box)}) is seen without scrolling`).toBe(true);
    }
    for (let i = 0; i < parts.length; i++) {
      for (let j = i + 1; j < parts.length; j++) {
        if (i === 0 && j === 1) continue; // the version line may be part of the heading
        const [a, boxA] = parts[i]!;
        const [b, boxB] = parts[j]!;
        expect(overlaps(boxA, boxB), `${width} px: ${a} (${show(boxA)}) and ${b} (${show(boxB)}) overlap`).toBe(false);
      }
    }
    const naming = await viewHeading(page, name).evaluate((heading, full) => {
      const overflowing = [heading, ...heading.querySelectorAll("*")].filter((element) => element.scrollWidth > element.clientWidth + 1);
      const clipped = overflowing.every((element) => /hidden|clip/.test(getComputedStyle(element).overflowX) || /hidden|clip/.test(getComputedStyle(element.parentElement ?? element).overflowX));
      const available = [heading, ...heading.querySelectorAll("*")].some((element) => element.getAttribute("title") === full || (element.getAttribute("aria-label") ?? "").includes(full) || element.textContent === full);
      return { clipped, available };
    }, LONG_NAME);
    expect(naming.clipped, `${width} px: a name too long for the heading is cut off inside it, not drawn over its neighbours`).toBe(true);
    expect(naming.available, `${width} px: the full name is available`).toBe(true);
  }
});

// =============================================================================================
// Scope: the agent's notes on a version are shown as a note beside the image, not over it.
// =============================================================================================

test("notes: the agent's notes on the version shown are beside the render, not over it", async ({ page, request }) => {
  const { project, first } = await seedTwoVersions(request, "Notes beside");
  const NOTE = "The gate on the left is missing.";
  // The stand-in model's renders have no notes; the page is given them in its state, as the agent stores them.
  await page.route(`**/api/projects/${project.id}/state`, async (route) => {
    const response = await route.fetch();
    const json = (await response.json()) as ProjectState;
    for (const artifact of json.artifacts) if (artifact.relPath === first.relPath) artifact.meta.caveats = NOTE;
    await route.fulfill({ response, json });
  });
  await openOneView(page, project.url, ABOVE);
  await showsVersion(page, first);
  const note = canvas(page).getByText(NOTE);
  await expect(note).toBeVisible();
  const [image, box] = [await boxOf(renderImage(page), "the render"), await boxOf(note, "the note")];
  expect(overlaps(image, box), `the note (${show(box)}) is not over the render (${show(image)})`).toBe(false);
});

// =============================================================================================
// Added after RED, at the coordinator's request, from the issue: the dialog viewer is removed, so
// a render opened anywhere is looked at in One view; a tool that cannot work is absent or says why
// (web-ui.md); and a view's state reads the same in One view as on its tile and in the panel (#59).
// =============================================================================================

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
function renderJob(projectId: string, source: string, fields: Record<string, unknown>) {
  return { id: `job-${Date.now().toString(36)}`, projectId, type: "render.view", payload: { source, label: "garden-side" }, result: null, error: null, message: "", progress: 0, createdAt: Date.now(), startedAt: null, finishedAt: null, ...fields };
}

test("open: a render chosen in the assistant's transcript opens in One view, showing that version", async ({ page, request }) => {
  const { project, state } = await seed(request, "Open from the transcript", [["from-above.jpg", ABOVE_BYTES]], 2);
  const view = inputNamed(state, "from-above.jpg");
  const [first] = rendersOf(state, view); // the newest version is the chosen one; the first is not
  await openRender(page, project.url);
  const pictures = assistant(page).getByRole("button").filter({ has: page.locator("img") });
  await expect(pictures, "the transcript shows both renders it made").toHaveCount(2);
  await pictures.first().click();
  await inOneView(page, ABOVE);
  await showsVersion(page, first!);
  await expect(page).toHaveURL(new RegExp(`[?&]view=${view.id}(&|$)`));
});

test("open: Deliver's Open shows the view's chosen render in One view", async ({ page, request }) => {
  const { project, view, first } = await seedTwoVersions(request, "Open from Deliver");
  await trackEventStreams(page);
  await page.goto(`${project.url}?phase=deliver`);
  await expect(canvas(page).getByRole("heading", { name: "Deliver", exact: true })).toBeVisible();
  await ready(page);
  await canvas(page).getByRole("button", { name: /\bopen\b/i }).first().click();
  await expect(page).toHaveURL(/[?&]phase=render(&|$)/);
  await inOneView(page, ABOVE);
  await showsVersion(page, first);
  await expect(page).toHaveURL(new RegExp(`[?&]view=${view.id}(&|$)`));
});

test("zoom: in All views the zoom tools cannot be used: absent from the rail or unavailable with a reason, and their keys change nothing", async ({ page, request }) => {
  const { project } = await seed(request, "Zoom in All views", [["street-side.jpg", STREET_BYTES], ["from-above.jpg", ABOVE_BYTES]], 1);
  await openRender(page, project.url);
  const tileImage = tile(page, ABOVE).getByRole("img", { name: /^Render: / });
  await loaded(tileImage);
  const before = await boxOf(tileImage, "a tile's render");
  const address = page.url();

  for (const name of [/^Zoom in\b/i, /^Zoom out\b/i, /^(Zoom to )?Fit\b/i]) {
    const button = railTool(page, name);
    if ((await button.count()) === 0) continue; // absent is fine
    await expect(button, `${name} says it cannot be used`).toHaveAttribute("aria-disabled", "true");
    const label = (await button.getAttribute("aria-label")) ?? "";
    const reason = ((await button.getAttribute("title")) ?? "").replace(label, "").replace(/\(\s*\S\s*\)/, "").trim();
    expect(reason.split(/\s+/).filter((word) => /[a-z]{2,}/i.test(word)).length, `${name}: the tooltip says why ("${reason}")`).toBeGreaterThanOrEqual(3);
    await button.click({ force: true });
  }
  for (const pattern of [/^zoom in\b/i, /^zoom in\b/i, /^zoom out\b/i, /^(zoom to )?fit\b/i]) await pressKey(page, await toolKey(pattern));
  await page.waitForTimeout(500);
  await expect(grid(page), "still on all views").toBeVisible();
  expect(page.url(), "the address did not change").toBe(address);
  expect(sameBox(await boxOf(tileImage, "a tile's render"), before), "nothing was zoomed").toBe(true);
});

for (const state of ["rendering", "failed"] as const) {
  test(`no render: a view whose first render is ${state === "rendering" ? "running" : "failed"}, opened in One view, says so and offers no strip, compare or download that would do nothing`, async ({ page, request }) => {
    const { project } = await seed(request, `One view, ${state}`, [["street-side.jpg", STREET_BYTES]], 1);
    const garden = await upload(request, project.id, "garden-side.jpg", STREET_BYTES);
    const downloads: string[] = [];
    page.on("download", (download) => downloads.push(download.url()));
    await openRender(page, project.url);
    const at = Date.now();
    const error = "Input buffer contains unsupported image format";
    await deliver(page, {
      type: "job.updated",
      job: renderJob(project.id, garden.relPath, state === "rendering"
        ? { status: "running", progress: 0.4, startedAt: at }
        : { status: "failed", error, startedAt: at - 2_000, finishedAt: at }),
    });
    await viewItem(page, GARDEN).click();
    await inOneView(page, GARDEN);

    if (state === "rendering") {
      await expect(canvas(page), "the canvas says the view is being rendered").toContainText(/(rendering|being\s+rendered)\b/i);
    } else {
      const { failureReason } = await phases();
      await expect(canvas(page), "the canvas says the render failed").toContainText(/failed\b/i);
      await expect(canvas(page), "with its reason in plain words").toContainText(failureReason(error));
    }
    await expect(strip(page), "no versions strip").toHaveCount(0);
    await expect(canvas(page).getByRole("button", { name: /4K|use this version|download/i }), "no control that needs a render").toHaveCount(0);
    await expect(canvas(page).getByRole("link", { name: /download/i })).toHaveCount(0);
    for (const name of [/^Compare\b/, /^Download\b/]) {
      const button = railTool(page, name);
      if ((await button.count()) === 0) continue; // absent is fine
      await expect(button, `${name} in the rail says it cannot be used`).toHaveAttribute("aria-disabled", "true");
    }
    await pressKey(page, await toolKey(/^compare\b/i));
    await pressKey(page, await toolKey(/^download\b/i));
    await page.waitForTimeout(1_000);
    await expect(divider(page), "compare did not open").toHaveCount(0);
    expect(downloads, "nothing was saved").toEqual([]);
  });
}
