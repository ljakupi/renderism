// Issue #59: the Render phase opens on all views side by side, one tile per view, each tile saying
// where its view stands (Not rendered, Rendering, Rendered, Failed), with filters by state above the
// grid. The states and the filters are decided by lib/render-states.ts (unit tests in
// test/render-states.test.ts); these tests check the page.
//
// What these tests rely on in the page (the contract of the "All views" grid):
// - the canvas is the page's main region, with the page title "Render" as a heading;
// - the grid is a list in the canvas whose accessible name contains "views" (for example "All
//   views"); each view of the project is exactly one of its list items, in the order of the views
//   panel, and the item's text holds the view's name;
// - a tile with a render shows the chosen version's image (an img named "Render: <name>", whose file
//   is the chosen version's thumbnail), "Version n of m" and the state "Rendered"; a tile being
//   rendered shows "Rendering", the view's original and a progressbar (role progressbar, or a
//   <progress>) carrying the progress; a failed tile shows "Failed" and the reason in plain words;
//   a tile without a render shows "Not rendered";
// - each tile has a link or a button whose accessible name holds the view's name; choosing it opens
//   the view (since #60 on the canvas, in One view, never in a dialog) and selects it (?view=<id>),
//   and the views panel marks it;
// - the filters are buttons or links in the canvas named "<state> <count>" ("All 4", "Rendered 2",
//   "Not rendered 1"); the chosen one is marked with aria-pressed, aria-current or aria-selected,
//   and the choice is kept in the address;
// - a note on a render ("See notes", "Check geometry") sits on the image's corner; "4K ready" is a
//   badge below the image;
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

/** The plain-words reasons of failures (issue #56), loaded per test so a missing module fails the test, not the file. */
const phases = () => import("../lib/phases.ts");

type StateInput = { id: string; kind: string; filename: string; relPath: string; width?: number | null; height?: number | null };
type StateArtifact = { id: string; projectId: string; kind: string; relPath: string; label: string; meta: Record<string, unknown>; jobId: string | null; createdAt: number };
type StateJob = { id: string; type: string; status: string; error: string | null; payload: unknown; createdAt: number };
type ProjectState = { inputs: StateInput[]; artifacts: StateArtifact[]; jobs: StateJob[]; agent: { running: boolean } };

const STREET_BYTES = readFileSync(sampleViewPath("street-side.jpg"));
const ABOVE_BYTES = readFileSync(sampleViewPath("from-above.jpg"));
const STREET = /street.side/i;
const ABOVE = /from.above/i;
const BROKEN = /broken/i;
const GARDEN = /garden.side/i;
/** A view name of 60 characters, as modelling programs export them: no space to break at. */
const LONG_NAME = "Strassenansicht_Nordwest_Hauptfassade_mit_Vordach_Vari_B.jpg";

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
const viewItem = (page: Page, name: RegExp) => viewsPanel(page).getByRole("link", { name }).or(viewsPanel(page).getByRole("button", { name }));
const messageBox = (page: Page) => page.getByRole("textbox", { name: "Message to the agent" });
const rail = (page: Page) => page.getByRole("toolbar");

async function isMarked(item: Locator): Promise<boolean> {
  return item.evaluate((element) => {
    const current = element.getAttribute("aria-current");
    return (current !== null && current !== "false") || element.getAttribute("aria-selected") === "true" || element.getAttribute("aria-pressed") === "true";
  });
}

/**
 * The view named `name` is open on its own (issue #60, One view): on the canvas, with the view's
 * name as a heading and no grid of tiles, and not in a dialog.
 */
async function openedOnItsOwn(page: Page, name: RegExp) {
  await expect(canvas(page).getByRole("heading", { name }).first(), "the opened view's name is the canvas's heading").toBeVisible();
  await expect(grid(page), "the grid gives way to the one view").toHaveCount(0);
  await expect(page.getByRole("dialog"), "no dialog opens").toHaveCount(0);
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
async function imagesSettled(page: Page) {
  await expect
    .poll(() => page.evaluate(() => [...document.images].every((img) => img.complete)), { message: "every image on the page has loaded" })
    .toBe(true);
  await page.evaluate(() => document.fonts.ready);
  await nextFrames(page);
}
/** The addresses of the files a tile's images show, decoded. */
const imageFiles = (scope: Locator) => scope.evaluate((element) => [...element.querySelectorAll("img")].map((img) => decodeURIComponent(img.currentSrc || img.src)));

async function trackLayoutShift(page: Page) {
  await page.addInitScript(() => {
    const shifts: number[] = [];
    (window as unknown as { __shifts: number[] }).__shifts = shifts;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) {
        if (!entry.hadRecentInput) shifts.push(entry.value);
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
}

/** The progress a progressbar shows, from 0 to 1, whatever scale it uses. */
const progressOf = (bar: Locator) =>
  bar.evaluate((element) => {
    if (element instanceof HTMLProgressElement) return element.value / element.max;
    const now = Number(element.getAttribute("aria-valuenow") ?? Number.NaN);
    const min = Number(element.getAttribute("aria-valuemin") ?? 0);
    const max = Number(element.getAttribute("aria-valuemax") ?? 100);
    return (now - min) / (max - min);
  });

/** Hand the page an event as if its event stream had delivered it. */
async function deliver(page: Page, event: unknown) {
  await page.evaluate((data) => {
    const source = ((window as unknown as { __eventSources?: EventSource[] }).__eventSources ?? []).find((s) => s.readyState === EventSource.OPEN);
    if (!source) throw new Error("the page has no open event stream");
    source.dispatchEvent(new MessageEvent("message", { data }));
  }, JSON.stringify(event));
  await nextFrames(page);
}

/**
 * A render counter, through the hook React offers its developer tools. After each commit it walks
 * the committed tree the way React's developer tools do (a subtree whose children were not
 * re-created did not render) and counts, per marked region of the page, the components that ran
 * and the elements whose props were replaced inside it. Regions are marked with
 * data-e2e-region="<name>" by the test.
 */
async function trackRenders(page: Page) {
  await page.addInitScript(() => {
    type Fiber = { tag: number; flags: number; child: Fiber | null; sibling: Fiber | null; alternate: Fiber | null; memoizedProps: unknown; stateNode: unknown };
    const COMPONENT = new Set([0, 1, 11, 14, 15]); // function, class, forwardRef, memo, simple memo
    const ELEMENT = new Set([5, 6]); // host element, text
    const PERFORMED_WORK = 1;
    const record = { counting: false, commits: 0, counts: {} as Record<string, number> };
    (window as unknown as { __renders: typeof record }).__renders = record;

    const regionOf = (node: unknown): HTMLElement | null => {
      const element = node instanceof Element ? node : node instanceof Node ? node.parentElement : null;
      return element?.closest<HTMLElement>("[data-e2e-region]") ?? null;
    };
    const count = (region: HTMLElement | null) => {
      const name = region?.dataset.e2eRegion;
      if (name) record.counts[name] = (record.counts[name] ?? 0) + 1;
    };
    /** The DOM nodes a component puts on the page at its top level. */
    const nodesOf = (fiber: Fiber): unknown[] => {
      const nodes: unknown[] = [];
      const walk = (parent: Fiber) => {
        for (let child = parent.child; child; child = child.sibling) {
          if (ELEMENT.has(child.tag)) nodes.push(child.stateNode);
          else walk(child);
        }
      };
      walk(fiber);
      return nodes;
    };
    const visit = (next: Fiber, previous: Fiber | null) => {
      if (COMPONENT.has(next.tag) && (!previous || (next.flags & PERFORMED_WORK) === PERFORMED_WORK)) {
        const regions = new Set(nodesOf(next).map(regionOf));
        if (regions.size === 1) count([...regions][0] ?? null);
      } else if (ELEMENT.has(next.tag) && (!previous || next.memoizedProps !== previous.memoizedProps)) {
        const region = regionOf(next.stateNode);
        // The region's own element belongs to whatever holds the region, not to the region.
        if (region && region !== next.stateNode) count(region);
      }
      if (previous && next.child === previous.child) return;
      for (let child = next.child; child; child = child.sibling) visit(child, child.alternate);
    };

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
      onCommitFiberRoot(_id: number, root: { current: Fiber }) {
        if (!record.counting) return;
        record.commits += 1;
        visit(root.current, root.current.alternate);
      },
    };
  });
}
async function markRegion(locator: Locator, name: string) {
  await locator.evaluate((element, region) => element.setAttribute("data-e2e-region", region), name);
}
const startCounting = (page: Page) => page.evaluate(() => Object.assign((window as unknown as { __renders: { counting: boolean } }).__renders, { counting: true }));
const stopCounting = (page: Page) =>
  page.evaluate(() => {
    const record = (window as unknown as { __renders: { counting: boolean; commits: number; counts: Record<string, number> } }).__renders;
    record.counting = false;
    return { commits: record.commits, counts: { ...record.counts } };
  });

type Box = { x: number; y: number; width: number; height: number };
const sameBox = (a: Box, b: Box) => Math.abs(a.x - b.x) <= 0.5 && Math.abs(a.y - b.y) <= 0.5 && Math.abs(a.width - b.width) <= 0.5 && Math.abs(a.height - b.height) <= 0.5;
const show = (box: Box | null) => (box ? `${Math.round(box.x)},${Math.round(box.y)} ${Math.round(box.width)} x ${Math.round(box.height)}` : "none");

// ---------------------------------------------------------------------------------------------
// Criterion: on the seeded sample building every view has exactly one tile, in the same order as
// the views panel, with the chosen version's image, the name and "Version n of m".
// ---------------------------------------------------------------------------------------------

test('tiles: on the sample building every view has exactly one tile, in the order of the views panel, with the chosen version\'s image, its name and "Version n of m"', async ({ page, request }) => {
  const { project, state, street, above } = await seedTwoVersions(request, "Sample building, two versions");
  const [street1, street2] = rendersOf(state, street);
  const [above1, above2] = rendersOf(state, above);
  await openRender(page, project.url);

  await expect(tiles(page)).toHaveCount(2);
  await expect(tile(page, STREET)).toHaveCount(1);
  await expect(tile(page, ABOVE)).toHaveCount(1);
  // The order of the views panel: the street side was added first.
  const panelOrder = [(await viewItem(page, STREET).boundingBox())!.y, (await viewItem(page, ABOVE).boundingBox())!.y];
  expect(panelOrder[0]!, "the views panel lists the street side first").toBeLessThan(panelOrder[1]!);
  await expect(tiles(page).nth(0)).toContainText(STREET);
  await expect(tiles(page).nth(1)).toContainText(ABOVE);

  // The street side's chosen version is its first; the view from above has none chosen, so its newest.
  await expect(tile(page, STREET)).toContainText(version(1, 2));
  await expect(tile(page, ABOVE)).toContainText(version(2, 2));
  for (const name of [STREET, ABOVE]) await expect(tile(page, name)).toContainText("Rendered");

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
    await expect(image).toHaveCount(1);
    await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), { message: "the tile's image loads" }).toBe(true);
  }
});

// ---------------------------------------------------------------------------------------------
// Scope: a view with no render shows a quiet placeholder and "Not rendered"; with views and no
// look yet, a way to Look; with no views, a way to Model. No control that does nothing.
// ---------------------------------------------------------------------------------------------

test('tiles: views without a render each have their tile with "Not rendered", and with no look yet the canvas leads to Look', async ({ page, request }) => {
  const project = await seedProject(request, { title: "Views, no look yet", views: ["street-side.jpg", "from-above.jpg"] });
  await openRender(page, project.url);

  await expect(tiles(page)).toHaveCount(2);
  await expect(tiles(page).nth(0)).toContainText(STREET);
  await expect(tiles(page).nth(1)).toContainText(ABOVE);
  for (const name of [STREET, ABOVE]) {
    await expect(tile(page, name)).toContainText("Not rendered");
    await expect(tile(page, name)).not.toContainText(/Version\s+\d/);
    await expect(tile(page, name).getByRole("img", { name: /^Render: / })).toHaveCount(0);
  }
  await expect(canvas(page).locator("button:disabled, [aria-disabled='true']"), "controls that cannot be used").toHaveCount(0);

  const toLook = canvas(page).getByRole("link", { name: /look/i }).or(canvas(page).getByRole("button", { name: /look/i }));
  await expect(toLook).toHaveCount(1);
  await toLook.click();
  await expect(page).toHaveURL(/[?&]phase=look(&|$)/);
  await expect(canvas(page).getByRole("heading", { name: "Look", exact: true })).toBeVisible();
});

test("tiles: with no views the Render canvas has no tiles and leads to Model", async ({ page, request }) => {
  const project = await seedProject(request, { title: "No views yet" });
  await openRender(page, project.url);
  await expect(canvas(page).getByRole("listitem")).toHaveCount(0);
  const toModel = canvas(page).getByRole("link", { name: /model|add views/i }).or(canvas(page).getByRole("button", { name: /model|add views/i }));
  await expect(toModel).toHaveCount(1);
  await toModel.click();
  await expect(page).toHaveURL(/[?&]phase=model(&|$)/);
});

// ---------------------------------------------------------------------------------------------
// Criterion: while a render runs (image model stubbed), that view's tile shows "Rendering" and
// progress; when it finishes the tile shows the new version without a reload, and the tile's box
// did not change size. During this, the chat and the other tiles did not re-render.
// ---------------------------------------------------------------------------------------------

test('progress: while a render runs its tile shows "Rendering" and its progress; when it finishes the tile shows the new version without a reload, in the same box; the chat and the other tiles do not re-render', async ({ page, request }) => {
  const project = await seedProject(request, { title: "Progress", views: ["street-side.jpg", "from-above.jpg"], renders: true });
  await upload(request, project.id, "garden-side.jpg", STREET_BYTES);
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

  await trackRenders(page);
  await openRender(page, project.url);
  const streetTile = tile(page, STREET);
  const aboveTile = tile(page, ABOVE);
  const gardenTile = tile(page, GARDEN);
  await expect(streetTile).toContainText(version(1, 1));
  await expect(streetTile).not.toContainText("Rendering");
  await imagesSettled(page);
  const chat = page.locator("aside, [role=complementary], [role=region]").filter({ has: messageBox(page) }).last();
  await expect(chat, "the assistant column is open").toBeVisible();
  await markRegion(streetTile, "the rendering tile");
  await markRegion(aboveTile, "another tile");
  await markRegion(gardenTile, "a tile without a render");
  await markRegion(chat, "the chat");
  const before = { street: await streetTile.boundingBox(), above: await aboveTile.boundingBox(), garden: await gardenTile.boundingBox() };
  await page.evaluate(() => Object.assign(window, { __notReloaded: true }));
  await startCounting(page);

  const at = Date.now();
  const job = {
    id: `job-e2e-${stamp}`, projectId: project.id, type: "render.view", payload: { source: street.relPath, label: "street-side" },
    result: null, error: null, createdAt: at, message: "",
  };
  await deliver(page, { type: "job.updated", job: { ...job, status: "queued", progress: 0, startedAt: null, finishedAt: null } });
  await expect(streetTile).toContainText("Rendering");

  await deliver(page, { type: "job.updated", job: { ...job, status: "running", progress: 0.3, message: "Rendering", startedAt: at, finishedAt: null } });
  const bar = streetTile.getByRole("progressbar");
  await expect.poll(() => progressOf(bar), { message: "the tile shows the render's progress" }).toBeCloseTo(0.3, 2);
  await expect
    .poll(() => imageFiles(streetTile), { message: "while rendering the tile shows the view's original" })
    .toEqual(expect.arrayContaining([expect.stringContaining(`${stem(street.relPath)}.`)]));
  await imagesSettled(page);
  const during = await streetTile.boundingBox();

  await deliver(page, { type: "job.updated", job: { ...job, status: "running", progress: 0.6, message: "Rendering", startedAt: at, finishedAt: null } });
  await expect.poll(() => progressOf(bar), { message: "the progress moves on" }).toBeCloseTo(0.6, 2);

  const { final: _final, ...meta } = first!.meta;
  const newVersion = { ...first!, id: `render-e2e-${stamp}`, relPath: nextPath, jobId: job.id, createdAt: at + 1_000, meta: { ...meta, web: nextWeb, attempt: 2 } };
  await deliver(page, { type: "artifact.created", artifact: newVersion });
  await deliver(page, { type: "job.updated", job: { ...job, status: "succeeded", progress: 1, message: "Rendering", startedAt: at, finishedAt: at + 1_000, result: { relPath: nextPath } } });

  await expect(streetTile).toContainText(version(2, 2));
  await expect(streetTile).not.toContainText("Rendering");
  await expect(streetTile.getByRole("progressbar")).toHaveCount(0);
  await expect
    .poll(() => imageFiles(streetTile), { message: "the tile shows the new version" })
    .toEqual(expect.arrayContaining([expect.stringContaining(`${stem(nextWeb)}.`)]));
  await expect.poll(async () => (await imageFiles(streetTile)).filter((file) => file.includes(`${stem(webOf(first!))}.`)), { message: "the old version is no longer shown" }).toEqual([]);
  await imagesSettled(page);
  const after = { street: await streetTile.boundingBox(), above: await aboveTile.boundingBox(), garden: await gardenTile.boundingBox() };
  const renders = await stopCounting(page);

  expect(await page.evaluate(() => (window as unknown as { __notReloaded?: boolean }).__notReloaded), "the page was not reloaded").toBe(true);
  expect(sameBox(during!, before.street!), `the tile's box while rendering: ${show(during)}, before: ${show(before.street)}`).toBe(true);
  expect(sameBox(after.street!, before.street!), `the tile's box after: ${show(after.street)}, before: ${show(before.street)}`).toBe(true);
  expect(sameBox(after.above!, before.above!), "the other tile did not move").toBe(true);
  expect(sameBox(after.garden!, before.garden!), "the tile without a render did not move").toBe(true);

  expect(renders.commits, "the render counter saw React commit the page's updates").toBeGreaterThanOrEqual(5);
  // The other tiles and the chat are still the same elements, so their renders were counted under their names.
  await expect(aboveTile).toHaveAttribute("data-e2e-region", "another tile");
  await expect(gardenTile).toHaveAttribute("data-e2e-region", "a tile without a render");
  await expect(chat).toHaveAttribute("data-e2e-region", "the chat");
  expect(renders.counts["another tile"] ?? 0, "renders inside the other tile").toBe(0);
  expect(renders.counts["a tile without a render"] ?? 0, "renders inside the tile without a render").toBe(0);
  expect(renders.counts["the chat"] ?? 0, "renders inside the chat").toBe(0);
});

// ---------------------------------------------------------------------------------------------
// Criteria with a failed render on the page. "broken.jpg" is not a readable image, so its render
// fails with the program's own message, and its thumbnail is refused with a 404 by design (#56):
// that request is the only console error allowed.
// ---------------------------------------------------------------------------------------------

test.describe("a project with a failed render", () => {
  test.use({ allowedConsoleErrors: [/Failed to load resource.*404.*\/thumbs\//] });

  // Criterion: a failed render shows its reason on its tile in a sentence a person can act on.
  test("failed: a failed render shows on its tile that it failed, with its reason in a sentence a person can act on", async ({ page, request }) => {
    const { failureReason } = await phases();
    const { project, failed } = await seedMixed(request, "A failed render");
    await openRender(page, project.url);
    const brokenTile = tile(page, BROKEN);
    await expect(brokenTile).toHaveCount(1);
    await expect(brokenTile).toContainText("Failed");
    const reason = failureReason(failed.error);
    expect(reason, "the reason the app gives for this failure is a sentence").toMatch(/^[A-Z].*[.!?]$/);
    await expect(brokenTile).toContainText(reason);
    await expect(brokenTile).not.toContainText(failed.error ?? "(no stored error)");
    await expect(brokenTile).not.toContainText(/render\.view|inputs\/|unsupported image format|job/i);
    // The rendered views beside it are not touched by the failure.
    await expect(tile(page, STREET)).not.toContainText("Failed");
    await expect(tile(page, ABOVE)).not.toContainText("Failed");
  });

  test("tiles: views in every state keep the order of the views panel, each with its own state", async ({ page, request }) => {
    const { project } = await seedMixed(request, "Every state in order");
    await openRender(page, project.url);
    await expect(tiles(page)).toHaveCount(4);
    const expected: [RegExp, string][] = [[STREET, "Rendered"], [BROKEN, "Failed"], [ABOVE, "Rendered"], [GARDEN, "Not rendered"]];
    for (const [index, [name, state]] of expected.entries()) {
      await expect(tiles(page).nth(index)).toContainText(name);
      await expect(tiles(page).nth(index)).toContainText(state);
    }
    const panel = [];
    for (const [name] of expected) panel.push((await viewItem(page, name).boundingBox())!.y);
    expect(panel, "the views panel lists them in the same order").toEqual([...panel].sort((a, b) => a - b));
  });

  // Criterion: choosing a filter changes the address and shows only matching tiles; a reload keeps
  // it; a state with no views has no filter.
  test("filters: choosing a filter changes the address and shows only matching tiles; a reload keeps it; a state with no views has no filter", async ({ page, request }) => {
    const { project } = await seedMixed(request, "Filters");
    await openRender(page, project.url);
    await expect(filter(page, "All", 4)).toHaveCount(1);
    await expect(filter(page, "Rendered", 2)).toHaveCount(1);
    await expect(filter(page, "Failed", 1)).toHaveCount(1);
    await expect(filter(page, "Not rendered", 1)).toHaveCount(1);
    await expect(anyFilter(page, "Rendering"), "no view is rendering, so there is no Rendering filter").toHaveCount(0);
    expect(await isMarked(filter(page, "All", 4)), "All is chosen when the phase opens").toBe(true);
    await expect(tiles(page)).toHaveCount(4);

    const before = page.url();
    await filter(page, "Failed", 1).click();
    await expect(page).not.toHaveURL(before);
    await expect(tiles(page)).toHaveCount(1);
    await expect(tiles(page).first()).toContainText(BROKEN);
    expect(await isMarked(filter(page, "Failed", 1))).toBe(true);
    expect(await isMarked(filter(page, "All", 4))).toBe(false);
    const filtered = page.url();

    await page.reload();
    await expect(canvas(page).getByRole("heading", { name: "Render", exact: true })).toBeVisible();
    expect(page.url(), "the reload keeps the address").toBe(filtered);
    await expect(tiles(page)).toHaveCount(1);
    await expect(tiles(page).first()).toContainText(BROKEN);
    await expect.poll(() => isMarked(filter(page, "Failed", 1)), { message: "the filter is still chosen after the reload" }).toBe(true);

    await filter(page, "Rendered", 2).click();
    await expect(tiles(page)).toHaveCount(2);
    await expect(tiles(page).nth(0)).toContainText(STREET);
    await expect(tiles(page).nth(1)).toContainText(ABOVE);

    await filter(page, "Not rendered", 1).click();
    await expect(tiles(page)).toHaveCount(1);
    await expect(tiles(page).first()).toContainText(GARDEN);

    await filter(page, "All", 4).click();
    await expect(tiles(page)).toHaveCount(4);
  });

  // Criterion: no section headed "Renders" or "Activity" remains, and nothing on the page mentions outside or inside.
  test('page: no section is headed "Renders" or "Activity", and nothing on the Render page mentions outside or inside', async ({ page, request }) => {
    const { project } = await seedMixed(request, "No old sections");
    for (const phase of ["model", "look", "render", "deliver"]) {
      await page.goto(`${project.url}?phase=${phase}`);
      await expect(canvas(page).getByRole("heading").first()).toBeVisible();
      await expect(page.getByRole("heading", { name: /^renders$/i }), `${phase}: a "Renders" heading`).toHaveCount(0);
      await expect(page.getByRole("heading", { name: /^activity$/i }), `${phase}: an "Activity" heading`).toHaveCount(0);
    }
    await openRender(page, project.url);
    await expect(tiles(page)).toHaveCount(4);
    const words = await page.evaluate(() => {
      const labels = [...document.body.querySelectorAll("[aria-label], [title], [alt], [placeholder]")].flatMap((element) =>
        ["aria-label", "title", "alt", "placeholder"].map((name) => element.getAttribute(name) ?? ""),
      );
      return [document.body.innerText, ...labels].join("\n");
    });
    expect(words).not.toMatch(/\b(outside|inside|exterior|interior)\b/i);
  });
});

// ---------------------------------------------------------------------------------------------
// Criterion: choosing a tile opens that view; the views panel marks the same view.
// ---------------------------------------------------------------------------------------------

test("open: choosing a tile opens that view, and the views panel marks the same view", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Open a tile", views: ["street-side.jpg", "from-above.jpg"], renders: true });
  const above = inputNamed(await stateOf(request, project.id), "from-above.jpg");
  await openRender(page, project.url);

  await openControl(tile(page, ABOVE), ABOVE).click();
  // Since #60 the view opens on the canvas, in One view.
  await openedOnItsOwn(page, ABOVE);
  await expect(canvas(page).getByRole("heading", { name: STREET })).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`[?&]view=${above.id}(&|$)`));
  await expect.poll(() => isMarked(viewItem(page, ABOVE)), { message: "the views panel marks the view that was opened" }).toBe(true);
  expect(await isMarked(viewItem(page, STREET)), "the other view is not marked").toBe(false);
});

test("open: in Render, choosing a view in the views panel opens that view", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Open from the panel", views: ["street-side.jpg", "from-above.jpg"], renders: true });
  await openRender(page, project.url);
  await viewItem(page, ABOVE).click();
  await openedOnItsOwn(page, ABOVE);
  await expect.poll(() => isMarked(viewItem(page, ABOVE))).toBe(true);
});

// ---------------------------------------------------------------------------------------------
// Scope: the warnings become a small note on the image's corner; "4K ready" stays as a badge.
// ---------------------------------------------------------------------------------------------

test('notes: "See notes" and "Check geometry" sit on the corner of the render; "4K ready" is a badge below it', async ({ page, request }) => {
  const project = await seedProject(request, { title: "Notes", views: ["street-side.jpg", "from-above.jpg"], renders: true });
  const state = await stateOf(request, project.id);
  const street = inputNamed(state, "street-side.jpg");
  const above = inputNamed(state, "from-above.jpg");
  // The stand-in model's renders have no notes and a good structure score, and no 4K version: the
  // page is given them in its state, as the agent's notes, the automatic check and a 4K download store them.
  await page.route(`**/api/projects/${project.id}/state`, async (route) => {
    const response = await route.fetch();
    const json = (await response.json()) as ProjectState;
    for (const artifact of json.artifacts) {
      if (artifact.meta.source === street.relPath) {
        artifact.meta.caveats = "The gate on the left is missing.";
        artifact.meta.hires = { relPath: artifact.relPath.replace(/\.png$/, ".4k.png"), size: "4K", width: 5704, height: 2852 };
      }
      if (artifact.meta.source === above.relPath) artifact.meta.structure = 0.2;
    }
    await route.fulfill({ response, json });
  });
  await openRender(page, project.url);
  await imagesSettled(page);

  for (const [name, note] of [[STREET, "See notes"], [ABOVE, "Check geometry"]] as const) {
    const image = tile(page, name).getByRole("img", { name: /^Render: / });
    const chip = tile(page, name).getByText(note, { exact: true });
    await expect(chip).toBeVisible();
    const [imageBox, chipBox] = [await image.boundingBox(), await chip.boundingBox()];
    const inside = imageBox && chipBox && chipBox.x >= imageBox.x - 0.5 && chipBox.y >= imageBox.y - 0.5 && chipBox.x + chipBox.width <= imageBox.x + imageBox.width + 0.5 && chipBox.y + chipBox.height <= imageBox.y + imageBox.height + 0.5;
    expect(inside, `"${note}" (${show(chipBox)}) sits on the image (${show(imageBox)})`).toBe(true);
  }
  const badge = tile(page, STREET).getByText("4K ready", { exact: true });
  await expect(badge).toBeVisible();
  const [imageBox, badgeBox] = [await tile(page, STREET).getByRole("img", { name: /^Render: / }).boundingBox(), await badge.boundingBox()];
  expect(badgeBox!.y, `"4K ready" (${show(badgeBox)}) is below the image (${show(imageBox)}), not on it`).toBeGreaterThanOrEqual(imageBox!.y + imageBox!.height - 0.5);
  await expect(tile(page, ABOVE).getByText("4K ready", { exact: true })).toHaveCount(0);
  await expect(tile(page, ABOVE).getByText("See notes", { exact: true })).toHaveCount(0);
});

// ---------------------------------------------------------------------------------------------
// Scope: the rail's Download tool saves the chosen version of the selected view.
// ---------------------------------------------------------------------------------------------

test("rail: Download saves the chosen version of the selected view, at working size", async ({ page, request }) => {
  const { project, state, street } = await seedTwoVersions(request, "Download from the rail");
  const [chosen, other] = rendersOf(state, street);
  // The stand-in model makes the same picture twice; the chosen version is given its own pixels so
  // the file that arrives shows which version it is.
  const marked: Buffer = await sharp({ create: { width: 1426, height: 713, channels: 3, background: "#5a6b7c" } }).png().toBuffer();
  writeFileSync(join(projectFolder(project.id), chosen!.relPath), marked);
  await openRender(page, project.url, `&view=${street.id}`);
  await expect.poll(() => isMarked(viewItem(page, STREET)), { message: "the view in the address is selected" }).toBe(true);

  const download = page.waitForEvent("download");
  await rail(page).getByRole("button", { name: /^Download\b/ }).click();
  const file = readFileSync(await (await download).path());
  expect(file.equals(marked), "the file is the chosen version of the selected view").toBe(true);
  expect(file.equals(readFileSync(join(projectFolder(project.id), other!.relPath))), "not the other version").toBe(false);
});

// ---------------------------------------------------------------------------------------------
// Criterion: with 20 views (until the heavy project of #55 exists), no image file loaded for a tile
// is wider than twice the tile, and loading shifts nothing (layout shift under 0.02). Scope: three
// tiles across at 1440 px.
// ---------------------------------------------------------------------------------------------

/** Width in pixels of an image file as fetched, read from its own header (orientation applied). */
async function fileWidth(bytes: Buffer): Promise<number> {
  const meta = (await sharp(bytes).metadata()) as { width?: number; height?: number; orientation?: number };
  const width = (meta.orientation ?? 1) >= 5 ? meta.height : meta.width;
  if (!width) throw new Error("the fetched file is not a readable image");
  return width;
}
const solidJpeg = (width: number, height: number, background: string): Promise<Buffer> => sharp({ create: { width, height, channels: 3, background } }).jpeg().toBuffer();

test("heavy: with 20 views, three across at 1440 px, loading moves nothing (layout shift under 0.02) and no image file loaded for a tile is wider than twice the tile", async ({ page, request }) => {
  test.setTimeout(360_000);
  const project = await seedProject(request, { title: "Twenty views" });
  // Eighteen views rendered, among them a portrait and a panorama; then two more without a render.
  for (let index = 1; index <= 16; index++) await upload(request, project.id, `view-${String(index).padStart(2, "0")}.jpg`, index % 2 ? STREET_BYTES : ABOVE_BYTES);
  await upload(request, project.id, "view-17-portrait.jpg", await solidJpeg(800, 1200, "#7a8a72"));
  await upload(request, project.id, "view-18-panorama.jpg", await solidJpeg(3000, 600, "#72808a"));
  await renderAll(request, project.id, 18, 300_000);
  await upload(request, project.id, "view-19.jpg", STREET_BYTES);
  await upload(request, project.id, "view-20-portrait.jpg", await solidJpeg(800, 1200, "#8a7f72"));

  const fetched = new Map<string, Promise<Buffer>>();
  page.on("response", (response) => {
    if (response.request().resourceType() === "image" && response.ok()) fetched.set(response.url(), response.body());
  });
  await trackLayoutShift(page);
  await openRender(page, project.url);
  await expect(tiles(page)).toHaveCount(20);

  const first = await Promise.all([0, 1, 2, 3].map(async (index) => (await tiles(page).nth(index).boundingBox())!));
  expect(Math.abs(first[0]!.y - first[1]!.y) <= 1 && Math.abs(first[0]!.y - first[2]!.y) <= 1, `the first three tiles are in one row: ${first.map(show).join("; ")}`).toBe(true);
  expect(first[0]!.x < first[1]!.x && first[1]!.x < first[2]!.x, "side by side, in order").toBe(true);
  expect(first[3]!.y, "the fourth tile starts the next row").toBeGreaterThan(first[0]!.y + first[0]!.height / 2);

  // Scroll through the whole canvas so every tile's image loads.
  const scrollHeight = await canvas(page).evaluate((element) => element.scrollHeight);
  for (let top = 0; top <= scrollHeight; top += 300) {
    await canvas(page).evaluate((element, y) => element.scrollTo(0, y), top);
    await nextFrames(page);
  }
  await expect
    .poll(() => grid(page).evaluate((list) => [...list.querySelectorAll("img")].filter((img) => !(img.complete && img.naturalWidth > 0)).length), {
      message: "every tile's image has loaded",
    })
    .toBe(0);

  const shift = await page.evaluate(() => (window as unknown as { __shifts: number[] }).__shifts.reduce((sum, value) => sum + value, 0));
  expect(shift, "layout shift while the grid loads").toBeLessThan(0.02);

  const shown = await grid(page).evaluate((list) =>
    [...list.querySelectorAll("img")].map((img) => ({ url: img.currentSrc, tile: (img.closest("li, [role=listitem]") ?? img).getBoundingClientRect().width })),
  );
  expect(shown.length, "the rendered tiles show their renders").toBeGreaterThanOrEqual(18);
  for (const { url, tile: width } of shown) {
    const body = fetched.get(url);
    expect(body, `the file shown in a tile (${url}) was fetched by this page`).toBeDefined();
    const fileW = await fileWidth(await body!);
    expect(fileW, `${url}: a ${fileW} px wide file for a ${Math.round(width)} px wide tile`).toBeLessThanOrEqual(2 * width);
  }
});

// ---------------------------------------------------------------------------------------------
// Criterion: at 1280 px and 1024 px nothing overlaps or is cut off. Everything works from the keyboard.
// ---------------------------------------------------------------------------------------------

for (const width of [1280, 1024]) {
  test(`layout: at ${width} px nothing in the Render canvas overlaps or is cut off; a 60-character view name is shortened with its full name available`, async ({ page, request }) => {
    const project = await seedProject(request, { title: `Render layout ${width}` });
    await upload(request, project.id, LONG_NAME, STREET_BYTES);
    await upload(request, project.id, "portrait.jpg", await solidJpeg(800, 1200, "#7a8a72"));
    await upload(request, project.id, "panorama.jpg", await solidJpeg(3000, 600, "#72808a"));
    await upload(request, project.id, "from-above.jpg", ABOVE_BYTES);
    await renderAll(request, project.id, 4);
    await upload(request, project.id, "garden-side.jpg", STREET_BYTES);
    await page.setViewportSize({ width, height: 800 });
    await openRender(page, project.url);
    await expect(tiles(page)).toHaveCount(5);
    for (const image of await grid(page).locator("img").all()) {
      await image.scrollIntoViewIfNeeded();
      await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
    }
    await canvas(page).evaluate((element) => element.scrollTo(0, 0));

    expect(await page.evaluate(() => document.documentElement.scrollWidth), "the page scrolls sideways").toBeLessThanOrEqual(width);
    const main = await canvas(page).evaluate((element) => ({ scrollWidth: element.scrollWidth, clientWidth: element.clientWidth }));
    expect(main.scrollWidth, `the canvas is wider than its column (${main.scrollWidth} against ${main.clientWidth})`).toBeLessThanOrEqual(main.clientWidth + 1);

    const parts: [string, Locator][] = [
      ["the page title", canvas(page).getByRole("heading", { name: "Render", exact: true })],
      ['the filter "All"', filter(page, "All", 5)],
      ['the filter "Rendered"', filter(page, "Rendered", 4)],
      ['the filter "Not rendered"', filter(page, "Not rendered", 1)],
    ];
    for (let index = 0; index < 5; index++) parts.push([`tile ${index + 1}`, tiles(page).nth(index)]);
    const column = (await canvas(page).boundingBox())!;
    const boxes: [string, Box][] = [];
    for (const [name, locator] of parts) {
      const box = await locator.boundingBox();
      expect(box, `${name} is on the page`).not.toBeNull();
      expect(box!.x, `${name} is cut off on the left`).toBeGreaterThanOrEqual(column.x - 0.5);
      expect(box!.x + box!.width, `${name} is cut off on the right`).toBeLessThanOrEqual(column.x + column.width + 0.5);
      boxes.push([name, box!]);
    }
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const [nameA, a] = boxes[i]!;
        const [nameB, b] = boxes[j]!;
        const overlap = a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;
        expect(overlap, `${nameA} (${show(a)}) and ${nameB} (${show(b)}) overlap`).toBe(false);
      }
    }
    const outside = await grid(page).evaluate((list) => {
      const found: string[] = [];
      for (const [index, item] of [...list.querySelectorAll(":scope > li, :scope > [role=listitem]")].entries()) {
        const box = item.getBoundingClientRect();
        // Text is checked below, with the long name; a clipped run of text may extend past its box unseen.
        for (const inner of item.querySelectorAll("img, svg, button, a, [role=progressbar], progress")) {
          const part = inner.getBoundingClientRect();
          if (part.width === 0 || part.height === 0) continue;
          if (part.left < box.left - 0.5 || part.right > box.right + 0.5 || part.top < box.top - 0.5 || part.bottom > box.bottom + 0.5) {
            found.push(`tile ${index + 1}: a ${inner.tagName.toLowerCase()} reaches outside the tile`);
          }
        }
      }
      return found;
    });
    expect(outside).toEqual([]);

    const longTile = tile(page, new RegExp(escape(LONG_NAME.slice(0, 24))));
    await expect(longTile).toHaveCount(1);
    const naming = await longTile.evaluate((item, full) => {
      const names = [full, full.replace(/\.[^.]+$/, "")];
      const elements = [item, ...item.querySelectorAll("*")];
      const available = elements.some((element) => names.some((name) => element.getAttribute("title") === name || (element.getAttribute("aria-label") ?? "").includes(name)));
      const shortened = elements.some((element) => {
        if (!names.some((name) => element.textContent?.includes(name))) return false;
        const style = getComputedStyle(element);
        const clamp = style.getPropertyValue("-webkit-line-clamp");
        return (style.textOverflow === "ellipsis" && element.scrollWidth > element.clientWidth + 1) || (clamp !== "" && clamp !== "none" && element.scrollHeight > element.clientHeight + 1);
      });
      return { available, shortened };
    }, LONG_NAME);
    expect(naming.shortened, "the 60-character name is shortened on its tile").toBe(true);
    expect(naming.available, "the full name is available (as a tooltip or in the tile's accessible name)").toBe(true);
  });
}

test("keyboard: the filters and the tiles are reached with Tab, show a focus ring, and work with Enter", async ({ page, request }) => {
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
    const ring = await target.evaluate((element) => {
      const style = getComputedStyle(element);
      return element.matches(":focus-visible") && ((style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0) || style.boxShadow !== "none");
    });
    expect(ring, `${what} shows a focus ring`).toBe(true);
  };

  const notRendered = filter(page, "Not rendered", 1);
  await tabTo(notRendered, 'the filter "Not rendered"');
  await page.keyboard.press("Enter");
  await expect(tiles(page)).toHaveCount(1);
  await expect.poll(() => isMarked(notRendered)).toBe(true);
  const all = filter(page, "All", 3);
  await all.focus();
  await page.keyboard.press("Enter");
  await expect(tiles(page)).toHaveCount(3);

  const open = openControl(tile(page, ABOVE), ABOVE);
  await tabTo(open, "the tile of the view from above");
  await page.keyboard.press("Enter");
  // Since #60 the view opens on the canvas, in One view; there is no dialog to close with Escape.
  await openedOnItsOwn(page, ABOVE);
});

// ---------------------------------------------------------------------------------------------
// Added after RED, from the issue's scope, at the coordinator's request.
// ---------------------------------------------------------------------------------------------

/** A render job of a view, as the server announces it. */
function renderJob(projectId: string, source: string, id: string, fields: Record<string, unknown>) {
  return { id, projectId, type: "render.view", payload: { source, label: "street-side" }, result: null, error: null, message: "", createdAt: Date.now(), ...fields };
}
/** Whether a control is announced as the chosen one (aria-current, aria-selected, aria-pressed or aria-checked). */
const isChosen = (item: Locator) => item.evaluate((element) => {
  const current = element.getAttribute("aria-current");
  return (current !== null && current !== "false") || ["aria-selected", "aria-pressed", "aria-checked"].some((name) => element.getAttribute(name) === "true");
});
const switchOption = (page: Page, name: string) =>
  canvas(page).getByRole("button", { name, exact: true })
    .or(canvas(page).getByRole("link", { name, exact: true }))
    .or(canvas(page).getByRole("tab", { name, exact: true }))
    .or(canvas(page).getByRole("radio", { name, exact: true }));

// Scope: a view being rendered shows "a progress bar and the time left when it is known".
test("progress: a running render whose progress is known shows the time left on its tile; a waiting one does not", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Time left", views: ["street-side.jpg", "from-above.jpg"], renders: true });
  const state = await stateOf(request, project.id);
  const street = inputNamed(state, "street-side.jpg");
  const above = inputNamed(state, "from-above.jpg");
  await openRender(page, project.url);

  await deliver(page, { type: "job.updated", job: renderJob(project.id, above.relPath, "job-waiting", { status: "queued", progress: 0, startedAt: null, finishedAt: null }) });
  await deliver(page, { type: "job.updated", job: renderJob(project.id, street.relPath, "job-running", { status: "running", progress: 0.5, startedAt: Date.now() - 30_000, finishedAt: null }) });
  await expect(tile(page, STREET)).toContainText("Rendering");
  await expect(tile(page, ABOVE)).toContainText("Rendering");
  await expect(tile(page, STREET).getByRole("progressbar")).toHaveCount(1);
  await expect(tile(page, STREET), "halfway after 30 seconds, the tile says how long is left").toContainText(/\d+\s*(s|sec|seconds?|min|minutes?)\b[^.]*?\bleft/i);
  await expect(tile(page, ABOVE), "a render waiting its turn has no time left yet").not.toContainText(/\bleft/i);
});

// Scope: the "All views / One view" switch in the heading.
test('switch: Render has "All views" and "One view" in its heading, All views chosen; One view opens the selected view', async ({ page, request }) => {
  const project = await seedProject(request, { title: "Switch", views: ["street-side.jpg", "from-above.jpg"], renders: true });
  const above = inputNamed(await stateOf(request, project.id), "from-above.jpg");
  await openRender(page, project.url, `&view=${above.id}`);

  await expect(switchOption(page, "All views")).toHaveCount(1);
  await expect(switchOption(page, "One view")).toHaveCount(1);
  expect(await isChosen(switchOption(page, "All views")), "All views is the one shown").toBe(true);
  expect(await isChosen(switchOption(page, "One view"))).toBe(false);
  const heading = (await canvas(page).getByRole("heading", { name: "Render", exact: true }).boundingBox())!;
  const option = (await switchOption(page, "All views").boundingBox())!;
  expect(option.y, "the switch is in the heading's row, above the tiles").toBeLessThan((await tiles(page).first().boundingBox())!.y);
  expect(option.y + option.height, "the switch is level with the page title").toBeGreaterThan(heading.y);

  // Since #60, One view opens the view on the canvas, and the switch then shows One view as chosen.
  await switchOption(page, "One view").click();
  await openedOnItsOwn(page, ABOVE);
  await expect.poll(() => isChosen(switchOption(page, "One view"))).toBe(true);
});

test('switch: with no view selected, "One view" still opens a view', async ({ page, request }) => {
  const project = await seedProject(request, { title: "Switch, nothing selected", views: ["street-side.jpg", "from-above.jpg"], renders: true });
  await openRender(page, project.url);
  await switchOption(page, "One view").click();
  await openedOnItsOwn(page, /street.side|from.above/i);
});

// Scope: "Choosing a tile ... opens that view", also for a view that has no render yet.
test("open: choosing the tile of a view with no render opens it with its original, and nothing in it that does not work", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Open without a render", views: ["street-side.jpg", "from-above.jpg"] });
  const above = inputNamed(await stateOf(request, project.id), "from-above.jpg");
  await openRender(page, project.url);

  await openControl(tile(page, ABOVE), ABOVE).click();
  // Since #60 the view opens on the canvas, in One view.
  await openedOnItsOwn(page, ABOVE);
  const viewer = canvas(page);
  const original = viewer.locator("img").filter({ visible: true });
  await expect.poll(() => original.evaluateAll((images) => images.map((img) => decodeURIComponent((img as HTMLImageElement).currentSrc || (img as HTMLImageElement).src))), { message: "the view's original is shown" })
    .toEqual(expect.arrayContaining([expect.stringContaining(`${stem(above.relPath)}.`)]));
  await expect.poll(() => original.first().evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), { message: "the original loads" }).toBe(true);
  await expect(viewer.locator("button:disabled, [aria-disabled='true']"), "controls in the viewer that cannot be used").toHaveCount(0);
  await expect(viewer.getByRole("button", { name: /4K|compare|use this version/i }), "controls that need a render").toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`[?&]view=${above.id}(&|$)`));
  await expect.poll(() => isMarked(viewItem(page, ABOVE))).toBe(true);
});

// Scope: the rail's Download saves "the chosen version of the selected view"; with no selected
// view that has a render it cannot work, so it says why and saves nothing.
for (const selection of ["no view selected", "the selected view has no render"] as const) {
  test(`rail: Download is unavailable with a reason, and saves nothing, when ${selection}`, async ({ page, request }) => {
    const project = await seedProject(request, { title: `Download, ${selection}`, views: ["street-side.jpg"], renders: true });
    const garden = await upload(request, project.id, "garden-side.jpg", STREET_BYTES);
    await openRender(page, project.url, selection === "no view selected" ? "" : `&view=${garden.id}`);
    if (selection !== "no view selected") await expect.poll(() => isMarked(viewItem(page, GARDEN))).toBe(true);
    const downloads: string[] = [];
    page.on("download", (download) => downloads.push(download.url()));

    const button = rail(page).getByRole("button", { name: /^Download\b/ });
    await expect(button).toHaveCount(1);
    await expect(button).toHaveAttribute("aria-disabled", "true");
    const name = (await button.getAttribute("aria-label")) ?? (await button.innerText());
    const tooltip = (await button.getAttribute("title")) ?? "";
    const reason = tooltip.replace(name, "").replace(/\(\s*\w\s*\)/, "").trim();
    expect(reason.split(/\s+/).filter((word) => /[a-z]{2,}/i.test(word)).length, `the tooltip says why it cannot be used: "${tooltip}"`).toBeGreaterThanOrEqual(3);

    // A button that says it cannot be used can still be clicked; Playwright would wait for it to be enabled.
    await button.click({ force: true });
    const { phaseTools } = await phases();
    const key = phaseTools("render").find((tool) => /^download\b/i.test(tool.name))?.shortcut;
    expect(key, "the Download tool has a key").toBeTruthy();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press(key!);
    await page.waitForTimeout(1_500);
    expect(downloads, "nothing was saved").toEqual([]);
  });
}

// Scope: "a filter with no views is absent", also when the filter in the address loses its last view.
test("filters: when the chosen state loses its last view the filter is gone and the grid is not left empty, live and when the address is opened again", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Filter that empties", views: ["street-side.jpg", "from-above.jpg"], renders: true });
  const street = inputNamed(await stateOf(request, project.id), "street-side.jpg");
  await openRender(page, project.url);
  const at = Date.now();
  await deliver(page, { type: "job.updated", job: renderJob(project.id, street.relPath, "job-empties", { status: "running", progress: 0.4, startedAt: at, finishedAt: null }) });
  await filter(page, "Rendering", 1).click();
  await expect(tiles(page)).toHaveCount(1);
  await expect.poll(() => isMarked(filter(page, "Rendering", 1))).toBe(true);
  const rendering = page.url();

  // The last render finishes while "Rendering" is chosen.
  await deliver(page, { type: "job.updated", job: renderJob(project.id, street.relPath, "job-empties", { status: "succeeded", progress: 1, startedAt: at, finishedAt: Date.now() }) });
  await expect(anyFilter(page, "Rendering"), "no view is rendering any more, so there is no Rendering filter").toHaveCount(0);
  await expect(tiles(page), "the grid shows the views, not nothing").toHaveCount(2);
  const chosenNow = await Promise.all([filter(page, "All", 2), filter(page, "Rendered", 2)].map(isChosen));
  expect(chosenNow.filter(Boolean).length, "one of the filters that exist is the chosen one").toBe(1);

  // The address that chose "Rendering", opened again when nothing renders.
  await page.goto(rendering);
  await expect(canvas(page).getByRole("heading", { name: "Render", exact: true })).toBeVisible();
  await expect(anyFilter(page, "Rendering")).toHaveCount(0);
  await expect(tiles(page)).toHaveCount(2);
  const chosenAgain = await Promise.all([filter(page, "All", 2), filter(page, "Rendered", 2)].map(isChosen));
  expect(chosenAgain.filter(Boolean).length, "one of the filters that exist is the chosen one").toBe(1);
});

// ---------------------------------------------------------------------------------------------
// Added after review, from the issue's criteria, at the coordinator's request.
// ---------------------------------------------------------------------------------------------

/** Layout shifts whose moved elements are in the canvas, summed; the top bar and the panels change on their own while renders run. */
async function trackCanvasShift(page: Page) {
  await page.addInitScript(() => {
    const record = { total: 0 };
    (window as unknown as { __canvasShift: typeof record }).__canvasShift = record;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean; sources?: { node?: Node | null }[] })[]) {
        const main = document.querySelector("main");
        if (!entry.hadRecentInput && main && (entry.sources ?? []).some((source) => source.node && main.contains(source.node))) record.total += entry.value;
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
}
const canvasShift = (page: Page) => page.evaluate(() => (window as unknown as { __canvasShift: { total: number } }).__canvasShift.total);
/** Every tile's box, in the grid's order. */
const tileBoxes = (page: Page) => tiles(page).evaluateAll((items) => items.map((item) => {
  const box = item.getBoundingClientRect();
  return { x: box.x, y: box.y, width: box.width, height: box.height };
}));

// Criteria: "the tile's box did not change size" while rendering and finishing; "loading shifts nothing (layout shift under 0.02)".
test("steady: when the first renders of a project land, no tile moves or changes size, and nothing in the canvas shifts", async ({ page, request }) => {
  const project = await seedProject(request, { title: "First renders land", views: ["street-side.jpg", "from-above.jpg"] });
  await upload(request, project.id, "garden-side.jpg", STREET_BYTES);
  await upload(request, project.id, "courtyard.jpg", ABOVE_BYTES);
  await trackCanvasShift(page);
  await openRender(page, project.url);
  await expect(tiles(page)).toHaveCount(4);
  for (const name of [STREET, ABOVE, GARDEN]) await expect(tile(page, name)).toContainText("Not rendered");
  await imagesSettled(page);
  const before = await tileBoxes(page);
  const shiftBefore = await canvasShift(page);

  await renderAll(request, project.id, 4);
  for (const name of [STREET, ABOVE, GARDEN]) await expect(tile(page, name)).toContainText(version(1, 1));
  await imagesSettled(page);
  const after = await tileBoxes(page);
  const shift = (await canvasShift(page)) - shiftBefore;

  for (const [index, box] of before.entries()) {
    expect(sameBox(after[index]!, box), `tile ${index + 1}: ${show(after[index]!)} after the renders, ${show(box)} before`).toBe(true);
  }
  expect(shift, "layout shift in the canvas while the first renders land").toBeLessThan(0.02);
});

test.describe("a project with a view that cannot be read", () => {
  test.use({ allowedConsoleErrors: [/Failed to load resource.*404.*\/thumbs\//] });

  test("steady: when a render fails, its tile does not grow and the tiles below it do not move", async ({ page, request }) => {
    // broken.jpg first, so its tile is in the first row (three across at 1440 px) with a row below it.
    const project = await seedProject(request, { title: "A render fails" });
    await upload(request, project.id, "broken.jpg", Buffer.from("this is not an image"));
    await upload(request, project.id, "street-side.jpg", STREET_BYTES);
    await upload(request, project.id, "from-above.jpg", ABOVE_BYTES);
    await upload(request, project.id, "garden-side.jpg", STREET_BYTES);
    await trackCanvasShift(page);
    await openRender(page, project.url);
    await expect(tiles(page)).toHaveCount(4);
    await imagesSettled(page);
    const before = await tileBoxes(page);
    expect(before[3]!.y, "the fourth tile is in a row below the failing one").toBeGreaterThan(before[0]!.y + before[0]!.height / 2);
    const shiftBefore = await canvasShift(page);

    await renderAll(request, project.id, 3);
    await expect(tile(page, BROKEN)).toContainText("Failed");
    for (const name of [STREET, ABOVE, GARDEN]) await expect(tile(page, name)).toContainText(version(1, 1));
    await imagesSettled(page);
    const after = await tileBoxes(page);
    const shift = (await canvasShift(page)) - shiftBefore;

    expect(sameBox(after[0]!, before[0]!), `the failed tile: ${show(after[0]!)} after, ${show(before[0]!)} before`).toBe(true);
    for (const [index, box] of before.entries()) {
      expect(sameBox(after[index]!, box), `tile ${index + 1}: ${show(after[index]!)} after, ${show(box)} before`).toBe(true);
    }
    expect(shift, "layout shift in the canvas while the renders land and one fails").toBeLessThan(0.02);
  });

  // Scope: one state per view; the views panel's line of state does not contradict the tile.
  test('panel: a view whose render failed says "Failed" in the views panel too, not "Not rendered"', async ({ page, request }) => {
    const { project } = await seedMixed(request, "Panel agrees with the tile");
    await openRender(page, project.url);
    await expect(tile(page, BROKEN)).toContainText("Failed");
    await expect(viewItem(page, BROKEN)).toContainText("Failed");
    await expect(viewItem(page, BROKEN)).not.toContainText(/not rendered|version\s+\d/i);
    await expect(viewItem(page, GARDEN)).toContainText("Not rendered");
  });

  // Scope: "Choosing a tile ... opens that view": never as a broken image.
  test("open: choosing a failed view whose image cannot be read shows no broken image: either it says it cannot be shown, or nothing opens", async ({ page, request }) => {
    const { project } = await seedMixed(request, "Open an unreadable view");
    await openRender(page, project.url);
    await openControl(tile(page, BROKEN), BROKEN).click();
    await page.waitForTimeout(1_000);
    // Since #60 a view opens on the canvas (One view), never in a dialog.
    await expect(page.getByRole("dialog")).toHaveCount(0);
    if ((await grid(page).count()) > 0) return; // nothing opened
    const viewer = canvas(page);
    await expect.poll(() => viewer.evaluate((main) => [...main.querySelectorAll("img")].every((img) => img.complete)), { message: "the canvas's images have settled" }).toBe(true);
    const broken = await viewer.evaluate((main) => [...main.querySelectorAll("img")].filter((img) => img.getBoundingClientRect().width > 0 && img.naturalWidth === 0).map((img) => img.currentSrc || img.src));
    expect(broken, "broken images on the canvas").toEqual([]);
    await expect(viewer, "the canvas says the view cannot be shown").toContainText(/can.?t be shown|cannot be shown|could not be (read|shown)|can.?t be read|cannot be read/i);
  });
});

// Scope (with #56): the address keeps the selected view; choosing one adds one step to the history.
for (const where of ["the views panel", "a tile"] as const) {
  test(`history: after choosing a view in ${where}, one Back returns to the previous address and to all views`, async ({ page, request }) => {
    const project = await seedProject(request, { title: `Back after ${where}`, views: ["street-side.jpg", "from-above.jpg"], renders: true });
    await openRender(page, project.url);
    const previous = page.url();
    if (where === "the views panel") await viewItem(page, ABOVE).click();
    else await openControl(tile(page, ABOVE), ABOVE).click();
    // Since #60 the view opens on the canvas, in One view; Back leaves it.
    await openedOnItsOwn(page, ABOVE);
    await expect(page).toHaveURL(/[?&]view=/);
    await page.goBack();
    await expect(page).toHaveURL(previous);
    await expect(grid(page), "back on all views").toBeVisible();
  });
}

// Criterion: "At 1280 px and 1024 px nothing overlaps or is cut off", with both side panels open.
test("layout: at 1024 px with the views panel and the assistant open, the canvas does not scroll sideways, no state is cut off and the page's lead reads in lines, not word by word", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Narrow canvas", views: ["street-side.jpg", "from-above.jpg"], renders: true });
  await upload(request, project.id, "garden-side.jpg", STREET_BYTES);
  await page.setViewportSize({ width: 1024, height: 768 });
  await openRender(page, project.url);
  await expect(viewsPanel(page).getByRole("heading", { name: /^Views/ }), "the views panel is open").toBeVisible();
  await expect(messageBox(page), "the assistant is open").toBeVisible();
  await expect(tiles(page)).toHaveCount(3);
  await imagesSettled(page);

  const main = await canvas(page).evaluate((element) => ({ scrollWidth: element.scrollWidth, clientWidth: element.clientWidth }));
  expect(main.scrollWidth, `the canvas scrolls sideways (${main.scrollWidth} against ${main.clientWidth})`).toBeLessThanOrEqual(main.clientWidth + 1);

  const cut = await grid(page).evaluate((list) => {
    const found: string[] = [];
    for (const [index, item] of [...list.querySelectorAll(":scope > li, :scope > [role=listitem]")].entries()) {
      const box = item.getBoundingClientRect();
      for (const element of item.querySelectorAll("*")) {
        const text = element.textContent?.trim() ?? "";
        if (element.children.length > 0 || !/^(Rendered|Rendering|Failed|Not rendered)$/.test(text)) continue;
        const part = element.getBoundingClientRect();
        if (part.left < box.left - 0.5 || part.right > box.right + 0.5) found.push(`tile ${index + 1}: "${text}" reaches outside the tile`);
        if (element.scrollWidth > element.clientWidth + 1) found.push(`tile ${index + 1}: "${text}" is cut off`);
      }
    }
    return found;
  });
  expect(cut).toEqual([]);

  const squeezed = await canvas(page).evaluate((root) => {
    const firstTile = root.querySelector("li, [role=listitem]");
    const limit = firstTile ? firstTile.getBoundingClientRect().top : Number.POSITIVE_INFINITY;
    return [...root.querySelectorAll("p")]
      .filter((p) => p.getBoundingClientRect().bottom <= limit && (p.textContent ?? "").trim().split(/\s+/).length >= 6)
      .map((p) => {
        const words = (p.textContent ?? "").trim().split(/\s+/).length;
        const style = getComputedStyle(p);
        const lineHeight = Number.parseFloat(style.lineHeight) || 1.2 * Number.parseFloat(style.fontSize);
        const lines = Math.round(p.getBoundingClientRect().height / lineHeight);
        return { text: (p.textContent ?? "").trim(), words, lines };
      })
      .filter(({ words, lines }) => lines > words / 2);
  });
  expect(squeezed, "text above the grid set at fewer than two words a line").toEqual([]);
});

// ---------------------------------------------------------------------------------------------
// Added after the review fixes, at the coordinator's request.
// ---------------------------------------------------------------------------------------------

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

    const state = await renderAll(request, project.id, 31, 300_000);
    const broken = inputNamed(state, "broken.jpg");
    const all = (await stateOf(request, project.id)).jobs;
    const failedAt = all.find((job) => job.status === "failed" && (job.payload as { source?: string }).source === broken.relPath)?.createdAt;
    expect(failedAt, "the page's state still holds the failed render").toBeDefined();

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

// Scope: "the time left when it is known". The render's own status line states how long its step
// takes ("Rendering (about 20 seconds)", packages/render/src/jobs.ts), so the time is known early.
test("progress: a running render whose status line states a time shows the time left even at low progress, and it counts down without new events", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Stated time", views: ["street-side.jpg", "from-above.jpg"], renders: true });
  const street = inputNamed(await stateOf(request, project.id), "street-side.jpg");
  await openRender(page, project.url);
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
  await expect.poll(secondsShown, { message: "at 15 % the tile already shows the time left the status line states" }).not.toBeNull();
  const first = (await secondsShown())!;
  expect(first, `${first} s left for a step stated as about 20 seconds`).toBeGreaterThanOrEqual(10);
  expect(first).toBeLessThanOrEqual(30);
  await expect.poll(async () => (await secondsShown()) ?? Number.POSITIVE_INFINITY, { message: "the time left goes down with no new event", timeout: 15_000 }).toBeLessThan(first);
});

// Scope: "A new version replaces the image ... after the new file is decoded." Until the new
// picture can show, the tile does not already claim the new version over the old picture.
test("progress: while the new version's picture cannot load yet, the tile keeps saying Rendering; once it loads it shows the new version", async ({ page, request }) => {
  const project = await seedProject(request, { title: "Decode first", views: ["street-side.jpg", "from-above.jpg"], renders: true });
  const state = await stateOf(request, project.id);
  const street = inputNamed(state, "street-side.jpg");
  const [first] = rendersOf(state, street);
  const stamp = Date.now().toString(36);
  const nextPath = `renders/e2e-${stamp}-street-side-2.png`;
  const nextWeb = nextPath.replace(/\.png$/, ".web.jpg");
  const folder = projectFolder(project.id);
  copyFileSync(join(folder, first!.relPath), join(folder, nextPath));
  copyFileSync(join(folder, webOf(first!)), join(folder, nextWeb));

  // Every request for the new version's picture is held until the test lets it through.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route((url) => decodeURIComponent(url.pathname).includes(`e2e-${stamp}-street-side-2.`), async (route) => {
    await held;
    await route.continue().catch(() => {});
  });
  await openRender(page, project.url);
  await imagesSettled(page);

  const at = Date.now();
  const job = renderJob(project.id, street.relPath, `job-decode-${stamp}`, { startedAt: at, finishedAt: null });
  try {
    await deliver(page, { type: "job.updated", job: { ...job, status: "running", progress: 0.9, message: "Checking the result against the source" } });
    await expect(tile(page, STREET)).toContainText("Rendering");
    const { final: _final, ...meta } = first!.meta;
    await deliver(page, { type: "artifact.created", artifact: { ...first!, id: `render-e2e-${stamp}`, relPath: nextPath, jobId: job.id, createdAt: at + 1_000, meta: { ...meta, web: nextWeb, attempt: 2 } } });
    await deliver(page, { type: "job.updated", job: { ...job, status: "succeeded", progress: 1, finishedAt: at + 1_000 } });
    await page.waitForTimeout(1_500);
    await expect(tile(page, STREET), "the new version is not claimed before its picture shows").not.toContainText(version(2, 2));
    await expect(tile(page, STREET)).toContainText("Rendering");
  } finally {
    release();
  }
  await expect(tile(page, STREET)).toContainText(version(2, 2));
  await expect(tile(page, STREET)).not.toContainText("Rendering");
  await expect
    .poll(() => imageFiles(tile(page, STREET)), { message: "the tile shows the new version" })
    .toEqual(expect.arrayContaining([expect.stringContaining(`${stem(nextWeb)}.`)]));
});

// ---------------------------------------------------------------------------------------------
// Added in the third round, at the coordinator's request. Criterion: "A failed render shows its
// reason on its tile in a sentence a person can act on": the whole sentence, readable, on a view
// with an earlier version and on one with none, without the tile growing.
// ---------------------------------------------------------------------------------------------

/** A reason the render code writes for people (packages/render), long, as failureReason() passes it on. */
const LONG_REASON = 'The reference crop "brick of the garden wall" is only 60x40 px, too small to carry a material or an object. Choose a larger box (at least 100 px on each side; the render is 1426 px wide).';

for (const width of [1440, 1024]) {
  test(`failed: at ${width} px the whole reason is readable on the tile, for a view with an earlier version and for one with none; the tile does not grow and still says which version it shows`, async ({ page, request }) => {
    test.setTimeout(180_000);
    const { failureReason } = await phases();
    const project = await seedProject(request, { title: `Whole reason at ${width}`, views: ["street-side.jpg", "from-above.jpg"], renders: true });
    const garden = await upload(request, project.id, "garden-side.jpg", STREET_BYTES);
    const street = inputNamed(await stateOf(request, project.id), "street-side.jpg");
    await page.setViewportSize({ width, height: 900 });
    await openRender(page, project.url);
    await expect(tile(page, GARDEN)).toContainText("Not rendered");
    await imagesSettled(page);
    const before = await tileBoxes(page);

    const at = Date.now();
    const cases = [
      { name: STREET, view: street, error: null, hasVersion: true },
      { name: GARDEN, view: garden, error: LONG_REASON, hasVersion: false },
    ];
    for (const { view, error } of cases) {
      await deliver(page, { type: "job.updated", job: renderJob(project.id, view.relPath, `job-failed-${view.id}`, { status: "failed", progress: 0, error, startedAt: at, finishedAt: at + 500, createdAt: at }) });
    }
    for (const { name } of cases) await expect(tile(page, name)).toContainText("Failed");
    await imagesSettled(page);

    // Soft checks, so a failure reports every case and the tiles' sizes, not only the first.
    for (const { name, error, hasVersion } of cases) {
      const reason = failureReason(error);
      const found = await tile(page, name).evaluate((item, sentence) => {
        const flat = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim();
        const holders = [...item.querySelectorAll<HTMLElement>("*")].filter((element) => flat(element.textContent).includes(sentence));
        const holder = holders.find((element) => ![...element.children].some((child) => flat(child.textContent).includes(sentence)));
        if (!holder) return { visible: false, problems: ["the reason is not text on the tile"] };
        const problems: string[] = [];
        if (holder.scrollWidth > holder.clientWidth + 1) problems.push(`cut off on the side (${holder.scrollWidth} px of text in ${holder.clientWidth} px)`);
        if (holder.scrollHeight > holder.clientHeight + 1) problems.push(`cut off below (${holder.scrollHeight} px of text in ${holder.clientHeight} px)`);
        const box = holder.getBoundingClientRect();
        for (let parent = holder.parentElement; parent && item.contains(parent); parent = parent.parentElement) {
          const style = getComputedStyle(parent);
          if (style.overflowX === "visible" && style.overflowY === "visible") continue;
          const clip = parent.getBoundingClientRect();
          if (box.left < clip.left - 0.5 || box.right > clip.right + 0.5 || box.top < clip.top - 0.5 || box.bottom > clip.bottom + 0.5) problems.push(`hidden by a <${parent.tagName.toLowerCase()}> that clips it`);
        }
        const style = getComputedStyle(holder);
        const shown = style.visibility !== "hidden" && style.display !== "none" && box.width > 0 && box.height > 0 && flat((item as HTMLElement).innerText).includes(sentence);
        return { visible: shown, problems };
      }, reason);
      expect.soft(found.visible, `${name}: the whole reason "${reason}" is visible text on the tile, not only a tooltip`).toBe(true);
      expect.soft(found.problems, `${name}: the reason is readable in full`).toEqual([]);
      if (hasVersion) await expect.soft(tile(page, name), `${name}: the tile still says which version it shows`).toContainText(version(1, 1), { timeout: 5_000 });
    }

    const after = await tileBoxes(page);
    for (const [index, box] of before.entries()) {
      expect.soft(sameBox(after[index]!, box), `tile ${index + 1}: ${show(after[index]!)} after the failures, ${show(box)} before`).toBe(true);
    }
  });
}

// ---------------------------------------------------------------------------------------------
// Final round, at the coordinator's request (the owner's decision): on a flat tile (a 4:1
// panorama) the failure's reason stays inside the tile's image box: not above the tile's top, not
// over the caption, not clipped; and the tile's box does not change when the failure arrives.
// ---------------------------------------------------------------------------------------------

const WIDE_RENDERED = /wide.garden.front/i;
const WIDE_UNRENDERED = /wide.street.front/i;

for (const width of [1440, 1024]) {
  test(`failed: at ${width} px on a 4:1 panorama, with an earlier version and with none, the whole reason stays inside the tile's image box, unclipped, and the tile does not change size`, async ({ page, request }) => {
    test.setTimeout(180_000);
    const { failureReason } = await phases();
    const project = await seedProject(request, { title: `Panorama reason at ${width}` });
    await upload(request, project.id, "wide-garden-front.jpg", await solidJpeg(2800, 700, "#72808a"));
    await renderAll(request, project.id, 1);
    await upload(request, project.id, "wide-street-front.jpg", await solidJpeg(2800, 700, "#7a8a72"));
    const state = await stateOf(request, project.id);
    const rendered = inputNamed(state, "wide-garden-front.jpg");
    const unrendered = inputNamed(state, "wide-street-front.jpg");
    await page.setViewportSize({ width, height: 900 });
    await openRender(page, project.url);
    await expect(tile(page, WIDE_RENDERED)).toContainText(version(1, 1));
    await expect(tile(page, WIDE_UNRENDERED)).toContainText("Not rendered");
    await imagesSettled(page);
    const before = await tileBoxes(page);

    const at = Date.now();
    for (const view of [rendered, unrendered]) {
      await deliver(page, { type: "job.updated", job: renderJob(project.id, view.relPath, `job-wide-${view.id}`, { status: "failed", progress: 0, error: LONG_REASON, startedAt: at, finishedAt: at + 500, createdAt: at }) });
    }
    for (const name of [WIDE_RENDERED, WIDE_UNRENDERED]) await expect(tile(page, name)).toContainText("Failed");
    await imagesSettled(page);
    const reason = failureReason(LONG_REASON);

    // Soft checks, so a failure reports both tiles and the tiles' sizes, not only the first.
    for (const [name, filename] of [[WIDE_RENDERED, "wide-garden-front"], [WIDE_UNRENDERED, "wide-street-front"]] as const) {
      const found = await tile(page, name).evaluate((item, { sentence, viewName }) => {
        const flat = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim();
        const all = [...item.querySelectorAll<HTMLElement>("*")];
        const innermost = (test: (text: string) => boolean) => {
          const holders = all.filter((element) => test(flat(element.textContent)));
          return holders.find((element) => ![...element.children].some((child) => test(flat(child.textContent)))) ?? null;
        };
        const holder = innermost((text) => text.includes(sentence));
        if (!holder) return { visible: false, problems: ["the reason is not text on the tile"] };
        const problems: string[] = [];
        const box = holder.getBoundingClientRect();
        const show = (r: DOMRect) => `${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)} x ${Math.round(r.height)}`;
        if (holder.scrollWidth > holder.clientWidth + 1) problems.push(`cut off on the side (${holder.scrollWidth} px of text in ${holder.clientWidth} px)`);
        if (holder.scrollHeight > holder.clientHeight + 1) problems.push(`cut off below (${holder.scrollHeight} px of text in ${holder.clientHeight} px)`);
        for (let parent = holder.parentElement; parent && item.contains(parent); parent = parent.parentElement) {
          const style = getComputedStyle(parent);
          if (style.overflowX === "visible" && style.overflowY === "visible") continue;
          const clip = parent.getBoundingClientRect();
          if (box.left < clip.left - 0.5 || box.right > clip.right + 0.5 || box.top < clip.top - 0.5 || box.bottom > clip.bottom + 0.5) problems.push(`hidden by a <${parent.tagName.toLowerCase()}> that clips it`);
        }

        // The image box: the tile's picture where it has one, else the part of the tile above its caption.
        const tileBox = item.getBoundingClientRect();
        const nameHolder = innermost((text) => text.includes(viewName) && !text.includes(sentence));
        const captionTop = nameHolder ? nameHolder.getBoundingClientRect().top : tileBox.bottom;
        const picture = [...item.querySelectorAll("img")].map((img) => img.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0).sort((a, b) => b.width * b.height - a.width * a.height)[0];
        const imageBox = picture ?? new DOMRect(tileBox.left, tileBox.top, tileBox.width, captionTop - tileBox.top);
        if (box.top < tileBox.top - 0.5) problems.push(`the reason (${show(box)}) reaches above the tile (${show(tileBox)})`);
        if (box.left < imageBox.left - 0.5 || box.right > imageBox.right + 0.5 || box.top < imageBox.top - 0.5 || box.bottom > imageBox.bottom + 0.5) {
          problems.push(`the reason (${show(box)}) is not inside the image box (${show(imageBox)})`);
        }
        // Nothing of the caption is covered: the name, the state, the version line.
        for (const element of all) {
          if (element === holder || element.contains(holder) || holder.contains(element) || element.children.length > 0) continue;
          const text = flat(element.textContent);
          if (!text || !(text.includes(viewName) || /^(Failed|Rendered|Rendering|Not rendered)$/.test(text) || /Version\s+\d/.test(text))) continue;
          const part = element.getBoundingClientRect();
          if (box.left < part.right - 0.5 && part.left < box.right - 0.5 && box.top < part.bottom - 0.5 && part.top < box.bottom - 0.5) problems.push(`the reason covers "${text}" in the caption`);
        }
        const style = getComputedStyle(holder);
        const shown = style.visibility !== "hidden" && style.display !== "none" && box.width > 0 && box.height > 0 && flat((item as HTMLElement).innerText).includes(sentence);
        return { visible: shown, problems };
      }, { sentence: reason, viewName: filename });
      expect.soft(found.visible, `${name}: the whole reason is visible text on the tile`).toBe(true);
      expect.soft(found.problems, `${name}: the reason is readable in full, inside the image box`).toEqual([]);
    }

    const after = await tileBoxes(page);
    for (const [index, box] of before.entries()) {
      expect.soft(sameBox(after[index]!, box), `tile ${index + 1}: ${show(after[index]!)} after the failure, ${show(box)} before`).toBe(true);
    }
  });
}
